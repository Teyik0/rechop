import type { Tx } from "@rechop/server/lib/db";
import { and, asc, eq, inArray, ne, notExists } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  locationTable,
  stockPoolLocationTable,
  stockPoolTable,
  storeTable,
} from "../../../../drizzle/schema";
import { LocationUnknown } from "../errors";
import type * as LocationModel from "../model";
import { exceptionsOf, readExceptions } from "./opening";
import { lockLocations, poolLocations } from "./queries";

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
      version: locationTable.version,
      createdAt: locationTable.createdAt,
      updatedAt: locationTable.updatedAt,
    })
    .from(locationTable)
    .where(locationId ? eq(locationTable.id, locationId) : undefined)
    .orderBy(asc(locationTable.createdAt), asc(locationTable.id));
  const ids = locations.map(({ id }) => id);
  const [pooled, exceptions] = ids.length
    ? await Promise.all([
        tx
          .select({
            locationId: stockPoolLocationTable.locationId,
            stockPoolId: stockPoolLocationTable.stockPoolId,
          })
          .from(stockPoolLocationTable)
          .where(inArray(stockPoolLocationTable.locationId, ids))
          .orderBy(asc(stockPoolLocationTable.stockPoolId)),
        readExceptions(tx, ids),
      ])
    : [[], []];
  return locations.map((location) => ({
    ...location,
    exceptions: exceptionsOf(location, exceptions),
    pools: pooled.flatMap(({ locationId: owner, stockPoolId }) =>
      owner === location.id ? [stockPoolId] : [],
    ),
  }));
}

export async function readPools(
  tx: Pick<Tx, "select">,
  stockPoolId?: string,
): Promise<LocationModel.stockPoolResult[]> {
  const pools = await tx
    .select({
      id: stockPoolTable.id,
      name: stockPoolTable.name,
      createdAt: stockPoolTable.createdAt,
      updatedAt: stockPoolTable.updatedAt,
    })
    .from(stockPoolTable)
    .where(stockPoolId ? eq(stockPoolTable.id, stockPoolId) : undefined)
    .orderBy(asc(stockPoolTable.createdAt), asc(stockPoolTable.id));
  const ids = pools.map(({ id }) => id);
  const members = ids.length
    ? await tx
        .select({
          stockPoolId: stockPoolLocationTable.stockPoolId,
          locationId: stockPoolLocationTable.locationId,
        })
        .from(stockPoolLocationTable)
        .where(inArray(stockPoolLocationTable.stockPoolId, ids))
        .orderBy(
          asc(stockPoolLocationTable.priority),
          asc(stockPoolLocationTable.locationId),
        )
    : [];
  const stores = ids.length
    ? await tx
        .select({ id: storeTable.id, stockPoolId: storeTable.stockPoolId })
        .from(storeTable)
        .where(inArray(storeTable.stockPoolId, ids))
        .orderBy(asc(storeTable.id))
    : [];
  return pools.map((pool) => ({
    ...pool,
    locations: members.flatMap(({ stockPoolId: owner, locationId }) =>
      owner === pool.id ? [locationId] : [],
    ),
    stores: stores.flatMap(({ id, stockPoolId: owner }) =>
      owner === pool.id ? [id] : [],
    ),
  }));
}

export async function soleLocation(tx: Pick<Tx, "select">, locationId: string) {
  const others = alias(stockPoolLocationTable, "others");
  const [alone] = await tx
    .select({ stockPoolId: stockPoolLocationTable.stockPoolId })
    .from(stockPoolLocationTable)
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
    .limit(1);
  return Boolean(alone);
}

export async function poolLocationsSet(
  tx: Pick<Tx, "select" | "insert" | "delete">,
  stockPoolId: string,
  locations: string[],
) {
  const before = await poolLocations(tx, stockPoolId);
  const known = await lockLocations(tx, [...before, ...locations], "update");
  const unknown = locations.filter((id) => !known.has(id));
  if (unknown.length) {
    return new LocationUnknown("locations", unknown);
  }
  const current = before.filter((id) => known.has(id));
  if (
    current.length === locations.length &&
    current.every((id, index) => id === locations[index])
  ) {
    return { changed: false, moved: false };
  }
  await tx
    .delete(stockPoolLocationTable)
    .where(eq(stockPoolLocationTable.stockPoolId, stockPoolId));
  await tx.insert(stockPoolLocationTable).values(
    locations.map((locationId, priority) => ({
      stockPoolId,
      locationId,
      priority,
    })),
  );
  return {
    changed: true,
    moved:
      current.length !== locations.length ||
      current.some((id) => !locations.includes(id)),
  };
}
