import type { Tx } from "@rechop/server/lib/db";
import { and, eq, inArray, sql } from "drizzle-orm";

import {
  inventoryLevelTable,
  stockPoolLocationTable,
} from "../../../../drizzle/schema";

interface Counted {
  id: string;
  onHand: number;
  reserved: number;
}

const countedIn = (node: unknown, found: Counted[] = []) => {
  if (Array.isArray(node)) {
    for (const item of node) {
      countedIn(item, found);
    }
  } else if (node && typeof node === "object") {
    if ("onHand" in node && "reserved" in node && "id" in node) {
      found.push(node as Counted);
    }
    for (const value of Object.values(node)) {
      countedIn(value, found);
    }
  }
  return found;
};

export async function pooledStock<T>(
  tx: Pick<Tx, "select">,
  node: T,
  stockPoolId: string | undefined,
) {
  const stocks = stockPoolId ? countedIn(node) : [];
  if (!(stockPoolId && stocks.length)) {
    return node;
  }
  const levels = await tx
    .select({
      id: inventoryLevelTable.inventoryId,
      left: sql<number>`sum(${inventoryLevelTable.onHand} - ${inventoryLevelTable.reserved})`.mapWith(
        Number,
      ),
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
          ...new Set(stocks.map(({ id }) => id)),
        ]),
      ),
    )
    .groupBy(inventoryLevelTable.inventoryId);
  const leftOf = new Map(levels.map(({ id, left }) => [id, left]));
  for (const stock of stocks) {
    stock.onHand = leftOf.get(stock.id) ?? 0;
    stock.reserved = 0;
  }
  return node;
}
