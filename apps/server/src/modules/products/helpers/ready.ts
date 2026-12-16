import type { Tx } from "@rechop/server/lib/db";
import type { SQLWrapper } from "drizzle-orm";
import { eq, exists, inArray, isNotNull, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  inventoryTable,
  productVariantTable,
} from "../../../../drizzle/schema";
import { leftIn } from "../../locations/helpers/queries";
import { PackReadyLeft } from "../errors";

export const readyStockId = sql<string>`${productVariantTable.readyStockId}`.as(
  "inventoryId",
);

export const drawsReady = (inventoryIds?: string[] | SQLWrapper) => {
  if (inventoryIds === undefined) {
    return isNotNull(productVariantTable.readyStockId);
  }
  return Array.isArray(inventoryIds)
    ? inArray(productVariantTable.readyStockId, inventoryIds)
    : eq(productVariantTable.readyStockId, inventoryIds);
};

export const isReadyStock = (inventoryId: AnyPgColumn) =>
  exists(
    new QueryBuilder()
      .select({ id: productVariantTable.id })
      .from(productVariantTable)
      .where(eq(productVariantTable.readyStockId, inventoryId)),
  );

export const readyStocksOf = async (
  tx: Pick<Tx, "select">,
  variantIds: string[],
  pool?: string,
) =>
  variantIds.length
    ? await tx
        .select({
          variantId: productVariantTable.id,
          inventoryId: inventoryTable.id,
          onHand: inventoryTable.onHand,
          left: (pool
            ? leftIn(pool, inventoryTable.id)
            : sql<number>`${inventoryTable.onHand} - ${inventoryTable.reserved}`
          ).mapWith(Number),
        })
        .from(productVariantTable)
        .innerJoin(
          inventoryTable,
          eq(inventoryTable.id, productVariantTable.readyStockId),
        )
        .where(inArray(productVariantTable.id, variantIds))
    : [];

export const packsFrom = (draws: { perPack: number; quantity: number }[]) =>
  draws.length
    ? Math.min(
        ...draws.map(({ perPack, quantity }) => Math.floor(quantity / perPack)),
      )
    : null;

export async function emptyReadyStocks(tx: Tx, variantIds: string[]) {
  const ready = await readyStocksOf(tx, variantIds);
  const left = ready.find(({ onHand }) => onHand > 0);
  return left ? new PackReadyLeft(left.variantId, left.onHand) : ready;
}
