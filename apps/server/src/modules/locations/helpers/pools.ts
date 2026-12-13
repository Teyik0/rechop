import type { Tx } from "@rechop/server/lib/db";
import { and, asc, eq, inArray, ne, notExists, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  inventoryLevelTable,
  inventoryTable,
  locationTable,
  stockPoolLocationTable,
  stockPoolTable,
  storeTable,
} from "../../../../drizzle/schema";
import type { StockMove } from "../../products/helpers/listing";
import { refreshListing, refreshMoved } from "../../products/helpers/listing";
import { BULK_REFRESH_ABOVE } from "../constants";
import { LocationUnknown } from "../errors";
import type * as LocationModel from "../model";
import { leftIn, lockLocations, poolLocations } from "./queries";

export async function readLocations(
  tx: Pick<Tx, "select">,
  locationId?: string,
): Promise<LocationModel.locationResult[]> {
  const locations = await tx
    .select({
      id: locationTable.id,
      name: locationTable.name,
      createdAt: locationTable.createdAt,
      updatedAt: locationTable.updatedAt,
    })
    .from(locationTable)
    .where(locationId ? eq(locationTable.id, locationId) : undefined)
    .orderBy(asc(locationTable.createdAt), asc(locationTable.id));
  const pooled = locations.length
    ? await tx
        .select({
          locationId: stockPoolLocationTable.locationId,
          stockPoolId: stockPoolLocationTable.stockPoolId,
        })
        .from(stockPoolLocationTable)
        .where(
          inArray(
            stockPoolLocationTable.locationId,
            locations.map(({ id }) => id),
          ),
        )
        .orderBy(asc(stockPoolLocationTable.stockPoolId))
    : [];
  return locations.map((location) => ({
    ...location,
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
  tx: Tx,
  stockPoolId: string,
  locations: string[],
  organizationId: string,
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
    return false;
  }
  const added = locations.filter((id) => !current.includes(id));
  const removed = current.filter((id) => !locations.includes(id));
  const left = sql<number>`${inventoryLevelTable.onHand} - ${inventoryLevelTable.reserved}`;
  const shifted =
    added.length || removed.length
      ? await tx
          .select({
            id: inventoryTable.id,
            productId: inventoryTable.productId,
            lowStockAt: inventoryTable.lowStockAt,
            before:
              sql<number>`min(${leftIn(stockPoolId, inventoryTable.id)})`.mapWith(
                Number,
              ),
            shift: sql<number>`sum(case when ${
              added.length
                ? inArray(inventoryLevelTable.locationId, added)
                : sql`false`
            } then ${left} else -(${left}) end)`.mapWith(Number),
          })
          .from(inventoryLevelTable)
          .innerJoin(
            inventoryTable,
            eq(inventoryTable.id, inventoryLevelTable.inventoryId),
          )
          .where(
            and(
              inArray(inventoryLevelTable.locationId, [...added, ...removed]),
              ne(inventoryLevelTable.onHand, inventoryLevelTable.reserved),
            ),
          )
          .groupBy(inventoryTable.id)
          .limit(BULK_REFRESH_ABOVE + 1)
      : [];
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
  if (shifted.length > BULK_REFRESH_ABOVE) {
    await refreshListing(tx);
  } else {
    const moves: StockMove[] = shifted.map(({ shift, ...stock }) => ({
      ...stock,
      scope: stockPoolId,
      after: stock.before + shift,
    }));
    await refreshMoved(tx, moves, organizationId);
  }
  return true;
}
