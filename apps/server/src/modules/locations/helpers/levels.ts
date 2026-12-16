import type { Tx } from "@rechop/server/lib/db";
import { pgArray } from "@rechop/server/lib/db";
import { and, asc, eq, gt, inArray, sql } from "drizzle-orm";

import {
  inventoryLevelTable,
  inventoryTable,
  stockPoolLocationTable,
} from "../../../../drizzle/schema";
import type { StockMove } from "../../products/helpers/listing";

export interface LevelDelta {
  inventoryId: string;
  locationId: string;
  onHand: number;
  placed?: boolean;
  reserved: number;
}

const merged = (deltas: LevelDelta[]) => {
  const byLevel = new Map<string, LevelDelta>();
  for (const delta of deltas) {
    const key = `${delta.inventoryId}/${delta.locationId}`;
    const held = byLevel.get(key);
    byLevel.set(key, {
      ...delta,
      onHand: delta.onHand + (held?.onHand ?? 0),
      placed: delta.placed || held?.placed,
      reserved: delta.reserved + (held?.reserved ?? 0),
    });
  }
  return [...byLevel.values()].filter(
    ({ onHand, placed, reserved }) => onHand || reserved || placed,
  );
};

const moved = (deltas: LevelDelta[]) =>
  sql`unnest(${pgArray(deltas.map((delta) => delta.inventoryId))}::uuid[], ${pgArray(deltas.map((delta) => delta.locationId))}::uuid[], ${pgArray(deltas.map((delta) => delta.onHand))}::bigint[], ${pgArray(deltas.map((delta) => delta.reserved))}::bigint[]) as moved(stock, place, held, kept)`;

export async function moveLevels(
  tx: Pick<Tx, "select" | "insert" | "update">,
  deltas: LevelDelta[],
  touched: string[] = [],
): Promise<StockMove[]> {
  const levels = merged(deltas);
  const ids = [
    ...new Set([...levels.map((level) => level.inventoryId), ...touched]),
  ];
  if (!ids.length) {
    return [];
  }
  const totals = new Map<string, { onHand: number; reserved: number }>();
  for (const { inventoryId, onHand, reserved } of levels) {
    const held = totals.get(inventoryId);
    totals.set(inventoryId, {
      onHand: onHand + (held?.onHand ?? 0),
      reserved: reserved + (held?.reserved ?? 0),
    });
  }
  const added = levels.filter(
    ({ onHand, placed, reserved }) =>
      placed || onHand > 0 || (onHand < 0 && !reserved),
  );
  if (added.length) {
    await tx
      .insert(inventoryLevelTable)
      .select(
        tx
          .select({
            inventoryId: inventoryTable.id,
            locationId: sql<string>`moved.place`.as("locationId"),
            organizationId: inventoryTable.organizationId,
            onHand: sql<number>`0`.as("onHand"),
            reserved: sql<number>`0`.as("reserved"),
          })
          .from(moved(added))
          .innerJoin(inventoryTable, eq(inventoryTable.id, sql`moved.stock`)),
      )
      .onConflictDoNothing();
  }
  if (levels.length) {
    const written = await tx
      .update(inventoryLevelTable)
      .set({
        onHand: sql`${inventoryLevelTable.onHand} + moved.held`,
        reserved: sql`${inventoryLevelTable.reserved} + moved.kept`,
      })
      .from(moved(levels))
      .where(
        and(
          eq(inventoryLevelTable.inventoryId, sql`moved.stock`),
          eq(inventoryLevelTable.locationId, sql`moved.place`),
        ),
      )
      .returning({ inventoryId: inventoryLevelTable.inventoryId });
    if (written.length !== levels.length) {
      throw new Error("An order moves stock at a location that holds none");
    }
    await tx
      .update(inventoryTable)
      .set({
        onHand: sql`${inventoryTable.onHand} + moved.held`,
        reserved: sql`${inventoryTable.reserved} + moved.kept`,
      })
      .from(
        moved(
          [...totals].map(([inventoryId, total]) => ({
            inventoryId,
            locationId: inventoryId,
            ...total,
          })),
        ),
      )
      .where(eq(inventoryTable.id, sql`moved.stock`));
  }
  const stocks = await tx
    .select({
      id: inventoryTable.id,
      productId: inventoryTable.productId,
      lowStockAt: inventoryTable.lowStockAt,
      after:
        sql<number>`${inventoryTable.onHand} - ${inventoryTable.reserved}`.mapWith(
          Number,
        ),
    })
    .from(inventoryTable)
    .where(inArray(inventoryTable.id, ids));
  const shift = levels.length
    ? sql<number>`coalesce(sum(moved.held - moved.kept), 0)`
    : sql<number>`0`;
  const pooled = tx
    .select({
      id: inventoryLevelTable.inventoryId,
      scope: stockPoolLocationTable.stockPoolId,
      after:
        sql<number>`sum(${inventoryLevelTable.onHand} - ${inventoryLevelTable.reserved})`.mapWith(
          Number,
        ),
      shift: shift.mapWith(Number),
    })
    .from(inventoryLevelTable)
    .innerJoin(
      stockPoolLocationTable,
      eq(stockPoolLocationTable.locationId, inventoryLevelTable.locationId),
    )
    .$dynamic();
  if (levels.length) {
    pooled.leftJoin(
      moved(levels),
      and(
        eq(inventoryLevelTable.inventoryId, sql`moved.stock`),
        eq(inventoryLevelTable.locationId, sql`moved.place`),
      ),
    );
  }
  const pools = await pooled
    .where(inArray(inventoryLevelTable.inventoryId, ids))
    .groupBy(
      inventoryLevelTable.inventoryId,
      stockPoolLocationTable.stockPoolId,
    );
  const moves: StockMove[] = stocks.map((stock) => {
    const total = totals.get(stock.id);
    return {
      ...stock,
      before: stock.after - ((total?.onHand ?? 0) - (total?.reserved ?? 0)),
    };
  });
  const totalOf = new Map(moves.map((move) => [move.id, move]));
  for (const { id, scope, after, shift: by } of pools) {
    const total = totalOf.get(id);
    const before = after - by;
    if (total && !(total.before === before && total.after === after)) {
      moves.push({ ...total, scope, before, after });
    }
  }
  return moves;
}

export interface Taken {
  id: string;
  inventoryId: string | null;
  orderItemId: string;
  quantity: number;
}

interface Place {
  left: number;
  locationId: string;
}

const wholeLine = (
  rows: { inventoryId: string; quantity: number }[],
  held: Map<string, Place[]>,
  order: string[],
) => {
  const needs = new Map<string, number>();
  for (const { inventoryId, quantity } of rows) {
    needs.set(inventoryId, (needs.get(inventoryId) ?? 0) + quantity);
  }
  return order.find((locationId) =>
    [...needs].every(([inventoryId, quantity]) =>
      held
        .get(inventoryId)
        ?.some(
          (place) => place.locationId === locationId && place.left >= quantity,
        ),
    ),
  );
};

const draw = (
  row: Taken & { inventoryId: string },
  places: Place[],
  newId: () => string,
) => {
  const drawn: (typeof row & { locationId: string })[] = [];
  let missing = row.quantity;
  for (const place of places) {
    const quantity = Math.min(place.left, missing);
    if (!quantity) {
      continue;
    }
    drawn.push({
      ...row,
      id: missing === row.quantity ? row.id : newId(),
      locationId: place.locationId,
      quantity,
    });
    place.left -= quantity;
    missing -= quantity;
  }
  if (missing) {
    throw new Error("A priced cart no longer fits the stock of its pool");
  }
  return drawn;
};

export async function allocate(
  tx: Pick<Tx, "select">,
  stockPoolId: string,
  taken: Taken[],
  newId: () => string,
) {
  const ids = [
    ...new Set(taken.flatMap(({ inventoryId }) => inventoryId ?? [])),
  ];
  const left = sql<number>`${inventoryLevelTable.onHand} - ${inventoryLevelTable.reserved}`;
  const levels = ids.length
    ? await tx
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
            inArray(inventoryLevelTable.inventoryId, ids),
            gt(left, 0),
          ),
        )
        .orderBy(
          asc(stockPoolLocationTable.priority),
          asc(stockPoolLocationTable.locationId),
        )
    : [];
  const held = Map.groupBy(levels, ({ inventoryId }) => inventoryId);
  const placed: (Taken & { inventoryId: string; locationId: string })[] = [];
  const order = [...new Set(levels.map(({ locationId }) => locationId))];
  const tracked = taken.flatMap(({ inventoryId, ...row }) =>
    inventoryId ? [{ ...row, inventoryId }] : [],
  );
  const lines = Map.groupBy(tracked, ({ orderItemId }) => orderItemId);
  for (const rows of lines.values()) {
    const together = wholeLine(rows, held, order);
    for (const row of rows) {
      const places = held.get(row.inventoryId) ?? [];
      const whole = places.find(({ locationId, left: free }) =>
        together ? locationId === together : free >= row.quantity,
      );
      placed.push(...draw(row, whole ? [whole] : places, newId));
    }
  }
  return placed;
}

export async function dropEmptyLevels(
  tx: Pick<Tx, "delete">,
  locationId: string,
) {
  await tx
    .delete(inventoryLevelTable)
    .where(
      and(
        eq(inventoryLevelTable.locationId, locationId),
        eq(inventoryLevelTable.onHand, 0),
        eq(inventoryLevelTable.reserved, 0),
      ),
    );
}
