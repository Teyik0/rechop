import type { Tx } from "@rechop/server/lib/db";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";

import {
  inventoryLevelTable,
  stockPoolLocationTable,
} from "../../../../drizzle/schema";

interface Needed {
  id: string;
  inventoryId: string;
  lineId: string;
  orderItemId: string;
  quantity: number;
}

type Free = Map<string, number>;

interface Parcels {
  placed: (Omit<Needed, "lineId"> & { locationId: string })[];
  places: Map<string, Free>;
  used: Set<string>;
}

const needsOf = (rows: Needed[]) => {
  const needs: Free = new Map();
  for (const { inventoryId, quantity } of rows) {
    needs.set(inventoryId, (needs.get(inventoryId) ?? 0) + quantity);
  }
  return [...needs];
};

const largestFirst = (groups: Needed[][]) => {
  const ordered = new Map(needsOf(groups.flat()));
  const contestedShare = (rows: Needed[]) =>
    Math.max(
      ...needsOf(rows).map(([inventoryId, quantity]) => {
        const total = ordered.get(inventoryId) ?? quantity;
        return quantity < total ? quantity / total : 0;
      }),
    );
  return groups.toSorted((a, b) => contestedShare(b) - contestedShare(a));
};

const wholeIn = (free: Free, groups: Needed[][]) => {
  const left = new Map(free);
  return groups.filter((rows) => {
    const needs = needsOf(rows);
    const fits = needs.every(
      ([inventoryId, quantity]) => (left.get(inventoryId) ?? 0) >= quantity,
    );
    if (fits) {
      for (const [inventoryId, quantity] of needs) {
        left.set(inventoryId, (left.get(inventoryId) ?? 0) - quantity);
      }
    }
    return fits;
  });
};

const ranked = <Option extends { covers: number; locationId: string }>(
  { used }: Parcels,
  options: Option[],
) =>
  options
    .filter(({ covers }) => covers > 0)
    .toSorted(
      (a, b) =>
        Number(used.has(b.locationId)) - Number(used.has(a.locationId)) ||
        b.covers - a.covers,
    );

const take = (
  { placed, places, used }: Parcels,
  { lineId, ...row }: Needed,
  locationId: string,
) => {
  const free = places.get(locationId);
  free?.set(row.inventoryId, (free.get(row.inventoryId) ?? 0) - row.quantity);
  used.add(locationId);
  placed.push({ ...row, locationId });
};

const placeWhole = (parcels: Parcels, groups: Needed[][]): Needed[] => {
  const [best] = ranked(
    parcels,
    [...parcels.places].map(([locationId, free]) => {
      const whole = wholeIn(free, groups);
      return { locationId, whole, covers: whole.length };
    }),
  );
  if (!best) {
    return groups.flat();
  }
  for (const row of best.whole.flat()) {
    take(parcels, row, best.locationId);
  }
  return placeWhole(
    parcels,
    groups.filter((rows) => !best.whole.includes(rows)),
  );
};

const placeSplit = (parcels: Parcels, row: Needed, newId: () => string) => {
  let missing = row.quantity;
  const sources = ranked(
    parcels,
    [...parcels.places].map(([locationId, free]) => ({
      locationId,
      covers: free.get(row.inventoryId) ?? 0,
    })),
  );
  for (const { covers, locationId } of sources) {
    const quantity = Math.min(covers, missing);
    if (quantity) {
      const id = missing === row.quantity ? row.id : newId();
      take(parcels, { ...row, id, quantity }, locationId);
      missing -= quantity;
    }
  }
  if (missing) {
    throw new Error("A priced cart no longer fits the stock of its pool");
  }
};

export async function allocate(
  tx: Pick<Tx, "select">,
  stockPoolId: string,
  needed: Needed[],
  newId: () => string,
) {
  if (!needed.length) {
    return [];
  }
  const left = sql<number>`${inventoryLevelTable.onHand} - ${inventoryLevelTable.reserved}`;
  const levels = await tx
    .select({
      inventoryId: inventoryLevelTable.inventoryId,
      locationId: inventoryLevelTable.locationId,
      left: left.mapWith(Number),
    })
    .from(inventoryLevelTable)
    .innerJoin(
      stockPoolLocationTable,
      eq(stockPoolLocationTable.locationId, inventoryLevelTable.locationId),
    )
    .where(
      and(
        eq(stockPoolLocationTable.stockPoolId, stockPoolId),
        inArray(inventoryLevelTable.inventoryId, [
          ...new Set(needed.map(({ inventoryId }) => inventoryId)),
        ]),
        gt(left, 0),
      ),
    )
    .orderBy(
      asc(stockPoolLocationTable.priority),
      asc(stockPoolLocationTable.locationId),
    );
  const places = new Map(
    [...Map.groupBy(levels, ({ locationId }) => locationId)].map(
      ([locationId, held]) => [
        locationId,
        new Map(held.map(({ inventoryId, left: free }) => [inventoryId, free])),
      ],
    ),
  );
  const parcels: Parcels = { placed: [], places, used: new Set() };
  let waiting = needed;
  for (const part of ["lineId", "orderItemId", "id"] as const) {
    const groups = Map.groupBy(waiting, (row) => row[part]);
    waiting = placeWhole(parcels, largestFirst([...groups.values()]));
  }
  for (const row of waiting) {
    placeSplit(parcels, row, newId);
  }
  return parcels.placed;
}
