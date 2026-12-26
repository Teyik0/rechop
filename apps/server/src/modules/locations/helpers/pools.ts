import type { Tx } from "@rechop/server/lib/db";
import { pgArray } from "@rechop/server/lib/db";
import {
  and,
  asc,
  desc,
  eq,
  exists,
  gt,
  inArray,
  ne,
  notExists,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  inventoryLevelTable,
  locationTable,
  shelfTable,
  stockPoolLocationTable,
  stockPoolTable,
  storeTable,
} from "../../../../drizzle/schema";
import { LocationUnknown } from "../errors";
import type * as LocationModel from "../model";
import { missedAt, readExpected } from "./missed";
import { exceptionsOf, readExceptions } from "./opening";
import { lockLocations, lockOrganization, lockPool } from "./queries";

export async function readLocations(
  tx: Pick<Tx, "select">,
  locationId?: string,
): Promise<LocationModel.locationResult[]> {
  const locations = await tx
    .select({
      id: locationTable.id,
      name: locationTable.name,
      address: locationTable.address,
      hours: locationTable.hours,
      pickup: locationTable.pickup,
      alertEmail: locationTable.alertEmail,
      holdsStock: sql<boolean>`${exists(
        tx
          .select({ id: inventoryLevelTable.inventoryId })
          .from(inventoryLevelTable)
          .where(
            and(
              eq(inventoryLevelTable.locationId, locationTable.id),
              gt(inventoryLevelTable.onHand, 0),
            ),
          ),
      )}`,
      version: locationTable.version,
      createdAt: locationTable.createdAt,
      updatedAt: locationTable.updatedAt,
    })
    .from(locationTable)
    .where(locationId ? eq(locationTable.id, locationId) : undefined)
    .orderBy(asc(locationTable.createdAt), asc(locationTable.id));
  const ids = locations.map(({ id }) => id);
  const [sellers, periods, expected] = ids.length
    ? await Promise.all([
        tx
          .select({
            id: storeTable.id,
            locationId: stockPoolLocationTable.locationId,
          })
          .from(storeTable)
          .innerJoin(
            stockPoolLocationTable,
            eq(stockPoolLocationTable.stockPoolId, storeTable.stockPoolId),
          )
          .where(inArray(stockPoolLocationTable.locationId, ids))
          .orderBy(asc(storeTable.createdAt), asc(storeTable.id)),
        readExceptions(tx, ids),
        readExpected(tx, ids),
      ])
    : [[], [], []];
  return locations.map((location) => {
    const exceptions = exceptionsOf(location, periods);
    return {
      ...location,
      exceptions,
      stores: sellers.flatMap(({ id, locationId: sold }) =>
        sold === location.id ? [id] : [],
      ),
      missedPickups: missedAt({ ...location, exceptions }, expected),
    };
  });
}

export async function createLocation(
  tx: Pick<Tx, "select" | "insert">,
  name: string,
) {
  await lockOrganization(tx);
  const id = Bun.randomUUIDv7();
  await tx.insert(locationTable).values({ id, name });
  return id;
}

const listed = alias(stockPoolLocationTable, "listed");

async function poolOf(
  tx: Pick<Tx, "select">,
  locations: string[],
  current: string | undefined,
) {
  const { locationId, priority, stockPoolId } = stockPoolLocationTable;
  const [pool] = await tx
    .select({ id: stockPoolId })
    .from(stockPoolLocationTable)
    .where(
      inArray(
        stockPoolId,
        tx
          .select({ id: listed.stockPoolId })
          .from(listed)
          .where(inArray(listed.locationId, locations.slice(0, 1))),
      ),
    )
    .groupBy(stockPoolId)
    .having(
      sql`array_agg(${locationId} order by ${priority}, ${locationId}) = ${pgArray(locations)}::uuid[]`,
    )
    .orderBy(
      ...(current ? [desc(eq(stockPoolId, current))] : []),
      asc(stockPoolId),
    )
    .limit(1);
  return pool?.id;
}

async function createPool(tx: Pick<Tx, "insert">, locations: string[]) {
  const id = Bun.randomUUIDv7();
  await tx.insert(stockPoolTable).values({ id });
  await tx.insert(stockPoolLocationTable).values(
    locations.map((locationId, priority) => ({
      stockPoolId: id,
      locationId,
      priority,
    })),
  );
  return id;
}

export async function poolSelling(
  tx: Pick<Tx, "select" | "insert">,
  locations: string[],
  current?: string,
) {
  const found = await poolOf(tx, locations, current);
  const pool = found && (await lockPool(tx, found));
  const known = await lockLocations(tx, locations);
  const unknown = locations.filter((id) => !known.has(id));
  if (unknown.length) {
    return new LocationUnknown("locations", unknown);
  }
  return pool ?? (await createPool(tx, locations));
}

export async function lockStorePool(
  tx: Pick<Tx, "select" | "insert">,
  current: string,
  locations: string[] | undefined,
) {
  if (locations) {
    return await poolSelling(tx, locations, current);
  }
  await lockPool(tx, current);
  return current;
}

const unusedPool = (tx: Pick<Tx, "select">) =>
  and(
    notExists(
      tx
        .select({ id: storeTable.id })
        .from(storeTable)
        .where(eq(storeTable.stockPoolId, stockPoolTable.id)),
    ),
    notExists(
      tx
        .select({ id: shelfTable.priceListId })
        .from(shelfTable)
        .where(eq(shelfTable.stockPoolId, stockPoolTable.id)),
    ),
  );

export async function dropUnusedPool(tx: Pick<Tx, "select" | "delete">) {
  const [unused] = await tx
    .select({ id: stockPoolTable.id })
    .from(stockPoolTable)
    .where(unusedPool(tx))
    .limit(1);
  if (!unused) {
    return false;
  }
  await lockPool(tx, unused.id, "update");
  await tx
    .delete(stockPoolTable)
    .where(and(eq(stockPoolTable.id, unused.id), unusedPool(tx)));
  return true;
}

export async function onlySellers(tx: Pick<Tx, "select">, locationId: string) {
  const others = alias(stockPoolLocationTable, "others");
  const alone = await tx
    .select({ name: storeTable.name })
    .from(storeTable)
    .innerJoin(
      stockPoolLocationTable,
      eq(stockPoolLocationTable.stockPoolId, storeTable.stockPoolId),
    )
    .where(
      and(
        eq(stockPoolLocationTable.locationId, locationId),
        notExists(
          tx
            .select({ locationId: others.locationId })
            .from(others)
            .where(
              and(
                eq(others.stockPoolId, stockPoolLocationTable.stockPoolId),
                ne(others.locationId, locationId),
              ),
            ),
        ),
      ),
    )
    .orderBy(asc(storeTable.createdAt), asc(storeTable.id));
  return alone.map(({ name }) => name);
}
