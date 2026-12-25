import type { Tx } from "@rechop/server/lib/db";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";

import {
  inventoryLevelTable,
  stockPoolLocationTable,
} from "../../../../drizzle/schema";

interface Needed {
  inventoryId: string;
  lineId: string;
  orderItemId: string;
  quantity: number;
  units: number;
}

type Free = Map<string, number>;

interface Place {
  free: Free;
  locationId: string;
}

interface Plan {
  placed: Map<string, Needed & { locationId: string }>;
  places: Place[];
  used: Set<string>;
}

interface Group {
  needs: [inventoryId: string, quantity: number][];
  rows: Needed[];
}

const needsOf = (rows: Needed[]) => {
  const needs: Free = new Map();
  for (const { inventoryId, quantity } of rows) {
    needs.set(inventoryId, (needs.get(inventoryId) ?? 0) + quantity);
  }
  return [...needs];
};

const grouped = (rows: Needed[], keyOf: (row: Needed) => string) =>
  [...Map.groupBy(rows, keyOf).values()].map((group): Group => ({
    needs: needsOf(group),
    rows: group,
  }));

const smallestFirst = (groups: Group[]) => {
  const ordered = new Map(needsOf(groups.flatMap(({ rows }) => rows)));
  const contestedShare = ({ needs }: Group) =>
    Math.max(
      ...needs.map(([inventoryId, quantity]) => {
        const total = ordered.get(inventoryId) ?? quantity;
        return quantity < total ? quantity / total : 0;
      }),
    );
  return groups
    .map((group) => ({ group, share: contestedShare(group) }))
    .toSorted((a, b) => a.share - b.share)
    .map(({ group }) => group);
};

const ORDERS = [
  (groups: Group[]) => smallestFirst(groups.toReversed()).toReversed(),
  smallestFirst,
  (groups: Group[]) => groups,
  (groups: Group[]) => groups.toReversed(),
] as const;

const fits = (free: Free, { needs }: Group) =>
  needs.every(
    ([inventoryId, quantity]) => (free.get(inventoryId) ?? 0) >= quantity,
  );

const wholeIn = (free: Free, groups: Group[]) => {
  const left = new Map(free);
  return groups.filter((group) => {
    const whole = fits(left, group);
    if (whole) {
      for (const [inventoryId, quantity] of group.needs) {
        left.set(inventoryId, (left.get(inventoryId) ?? 0) - quantity);
      }
    }
    return whole;
  });
};

const ranked = <Option extends { covers: number; place: Place }>(
  { used }: Plan,
  options: Option[],
) =>
  options
    .filter(({ covers }) => covers > 0)
    .toSorted(
      (a, b) =>
        Number(used.has(b.place.locationId)) -
          Number(used.has(a.place.locationId)) || b.covers - a.covers,
    );

const take = (
  { placed, used }: Plan,
  { free, locationId }: Place,
  row: Needed,
) => {
  const key = `${row.orderItemId}/${row.inventoryId}/${locationId}`;
  const quantity = row.quantity + (placed.get(key)?.quantity ?? 0);
  placed.set(key, { ...row, locationId, quantity });
  free.set(row.inventoryId, (free.get(row.inventoryId) ?? 0) - row.quantity);
  used.add(locationId);
};

const placeWhole = (plan: Plan, groups: Group[]) => {
  const waiting = new Set(groups);
  let options = plan.places.map((place) => ({
    place,
    groups: groups.filter((group) => fits(place.free, group)),
  }));
  while (true) {
    const [best] = ranked(
      plan,
      options.map(({ place, groups: held }) => {
        const whole = wholeIn(place.free, held);
        return { place, whole, covers: whole.length };
      }),
    );
    if (!best) {
      return [...waiting].flatMap(({ rows }) => rows);
    }
    for (const group of best.whole) {
      waiting.delete(group);
      for (const row of group.rows) {
        take(plan, best.place, row);
      }
    }
    options = options
      .map(({ place, groups: held }) => ({
        place,
        groups: held.filter((group) => waiting.has(group)),
      }))
      .filter(({ groups: held }) => held.length);
  }
};

const placeUnits = (plan: Plan, rows: Needed[]) => {
  let missing = Math.max(...rows.map(({ units }) => units));
  const cut = (units: number) =>
    rows.map((row) => ({
      ...row,
      quantity: (row.quantity / row.units) * units,
      units,
    }));
  const one = cut(1);
  const options = plan.places.map((place) => ({
    place,
    covers: Math.min(
      ...one.map(({ inventoryId, quantity }) =>
        Math.floor((place.free.get(inventoryId) ?? 0) / quantity),
      ),
    ),
  }));
  for (const { covers, place } of ranked(plan, options)) {
    const units = Math.min(covers, missing);
    if (units) {
      for (const row of cut(units)) {
        take(plan, place, row);
      }
      missing -= units;
    }
  }
  return missing ? cut(missing) : [];
};

const planned = (
  needed: Needed[],
  places: Place[],
  inOrder: (groups: Group[]) => Group[],
) => {
  const plan: Plan = {
    placed: new Map(),
    places: places.map(({ free, locationId }) => ({
      free: new Map(free),
      locationId,
    })),
    used: new Set(),
  };
  const whole = (rows: Needed[], keyOf: (row: Needed) => string) =>
    placeWhole(plan, inOrder(grouped(rows, keyOf)));
  const lines = whole(needed, ({ lineId }) => lineId);
  const items = whole(lines, ({ orderItemId }) => orderItemId);
  const units = grouped(items, ({ orderItemId }) => orderItemId).flatMap(
    ({ rows }) => placeUnits(plan, rows),
  );
  const stocks = whole(
    units,
    ({ inventoryId, orderItemId }) => `${orderItemId}/${inventoryId}`,
  );
  const missing = stocks.flatMap((row) =>
    placeUnits(plan, [{ ...row, units: row.quantity }]),
  );
  if (missing.length) {
    throw new Error("A priced cart no longer fits the stock of its pool");
  }
  const placed = [...plan.placed.values()];
  const cutLines = [
    ...Map.groupBy(placed, ({ lineId }) => lineId).values(),
  ].filter(
    (rows) => new Set(rows.map(({ locationId }) => locationId)).size > 1,
  );
  return { cuts: cutLines.length, parcels: plan.used.size, placed };
};

export async function allocate(
  tx: Pick<Tx, "select">,
  stockPoolId: string,
  needed: Needed[],
  newId: () => string,
  onlyAt?: string,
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
        onlyAt ? eq(inventoryLevelTable.locationId, onlyAt) : undefined,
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
  const places = [...Map.groupBy(levels, ({ locationId }) => locationId)].map(
    ([locationId, held]) => ({
      free: new Map(
        held.map(({ inventoryId, left: free }) => [inventoryId, free]),
      ),
      locationId,
    }),
  );
  const [first, ...others] = ORDERS;
  let best = planned(needed, places, first);
  const shared = needsOf(needed).length < needed.length;
  for (const inOrder of others) {
    if (!shared || (best.cuts === 0 && best.parcels <= 2)) {
      break;
    }
    const plan = planned(needed, places, inOrder);
    if ((plan.cuts - best.cuts || plan.parcels - best.parcels) < 0) {
      best = plan;
    }
  }
  return best.placed.map(
    ({ inventoryId, locationId, orderItemId, quantity }) => ({
      id: newId(),
      inventoryId,
      locationId,
      orderItemId,
      quantity,
    }),
  );
}
