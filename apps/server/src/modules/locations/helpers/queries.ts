import type { Tx } from "@rechop/server/lib/db";
import { currentTenant } from "@rechop/server/lib/db/tenant";
import type { SQLWrapper } from "drizzle-orm";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import { alias, QueryBuilder } from "drizzle-orm/pg-core";

import {
  inventoryLevelTable,
  locationTable,
  organizationTable,
  stockPoolLocationTable,
  stockPoolTable,
  storeTable,
} from "../../../../drizzle/schema";
import { LocationUnknown } from "../errors";

export async function lockOrganization(tx: Pick<Tx, "select">) {
  await tx
    .select({ id: organizationTable.id })
    .from(organizationTable)
    .where(eq(organizationTable.id, currentTenant))
    .for("no key update");
}

const pooledLevel = alias(inventoryLevelTable, "pooledLevel");
const pooledAt = alias(stockPoolLocationTable, "pooledAt");

export const leftIn = (
  stockPoolId: SQLWrapper | string,
  inventoryId: SQLWrapper,
) =>
  sql<number>`coalesce((${new QueryBuilder()
    .select({
      left: sql`sum(${pooledLevel.onHand} - ${pooledLevel.reserved})`,
    })
    .from(pooledLevel)
    .innerJoin(pooledAt, eq(pooledAt.locationId, pooledLevel.locationId))
    .where(
      and(
        eq(pooledLevel.inventoryId, inventoryId),
        eq(pooledAt.stockPoolId, stockPoolId),
      ),
    )}), 0)`;

export async function lockLocations(
  tx: Pick<Tx, "select">,
  ids: readonly string[],
  mode: "key share" | "share" = "key share",
) {
  const locked = ids.length
    ? await tx
        .select({ id: locationTable.id })
        .from(locationTable)
        .where(inArray(locationTable.id, [...new Set(ids)]))
        .orderBy(asc(locationTable.id))
        .for(mode)
    : [];
  return new Set(locked.map(({ id }) => id));
}

export async function firstLocation(tx: Pick<Tx, "select">) {
  const [first] = await tx
    .select({ id: locationTable.id })
    .from(locationTable)
    .orderBy(asc(locationTable.createdAt), asc(locationTable.id))
    .limit(1)
    .for("key share");
  if (!first) {
    throw new Error("An organization always keeps one location");
  }
  return first.id;
}

export async function stockLocation(
  tx: Pick<Tx, "select">,
  locationId: string | undefined,
  field = "locationId",
) {
  if (!locationId) {
    return await firstLocation(tx);
  }
  const locked = await lockLocations(tx, [locationId]);
  return locked.has(locationId)
    ? locationId
    : new LocationUnknown(field, [locationId]);
}

export async function lockPool(
  tx: Pick<Tx, "select">,
  stockPoolId: string,
  mode: "share" | "update" = "share",
) {
  const [pool] = await tx
    .select({ id: stockPoolTable.id })
    .from(stockPoolTable)
    .where(eq(stockPoolTable.id, stockPoolId))
    .for(mode);
  return pool?.id;
}

export async function unknownLocations(
  tx: Pick<Tx, "select">,
  ids: readonly string[] = [],
) {
  const known = ids.length
    ? await tx
        .select({ id: locationTable.id })
        .from(locationTable)
        .where(inArray(locationTable.id, [...ids]))
    : [];
  const unknown = ids.filter((id) => !known.some((found) => found.id === id));
  return unknown.length ? [new LocationUnknown("locations", unknown)] : [];
}

export const poolLocations = async (
  tx: Pick<Tx, "select">,
  stockPoolId: string,
) => {
  const rows = await tx
    .select({ id: stockPoolLocationTable.locationId })
    .from(stockPoolLocationTable)
    .where(eq(stockPoolLocationTable.stockPoolId, stockPoolId))
    .orderBy(
      asc(stockPoolLocationTable.priority),
      asc(stockPoolLocationTable.locationId),
    );
  return rows.map(({ id }) => id);
};

export const addressOf = async (tx: Pick<Tx, "select">, id: string) => {
  const [location] = await tx
    .select({ address: locationTable.address })
    .from(locationTable)
    .where(eq(locationTable.id, id));
  return location?.address;
};

export const sellingAddresses = async (
  tx: Pick<Tx, "select">,
  storeId: string,
) => {
  const rows = await tx
    .select({ address: locationTable.address })
    .from(storeTable)
    .innerJoin(
      stockPoolLocationTable,
      eq(stockPoolLocationTable.stockPoolId, storeTable.stockPoolId),
    )
    .innerJoin(
      locationTable,
      eq(locationTable.id, stockPoolLocationTable.locationId),
    )
    .where(eq(storeTable.id, storeId));
  return rows.flatMap(({ address }) => address ?? []);
};

export async function lockSelling(
  tx: Pick<Tx, "select">,
  stockPoolId: string,
  also: string[] = [],
  mode?: "key share" | "share",
) {
  await lockPool(tx, stockPoolId);
  const locations = await poolLocations(tx, stockPoolId);
  await lockLocations(tx, [...locations, ...also], mode);
  return locations;
}
