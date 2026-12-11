import type { db, Tx } from "@spice-world/server/lib/db";
import { and, asc, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  bundleVariantTranslationTable,
  inventoryTable,
  productTable,
  productTranslationTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { inDefaultLocale } from "../../locales/helpers/queries";
import { RELINKED } from "../../products/constants";
import { choiceVariants } from "../../products/helpers/choice";
import { available } from "../../products/helpers/listing";
import { lockStock } from "../../products/helpers/stock";
import { PackNotAssemblable, PackVariantNotFound } from "../errors";
import type * as InventoryModel from "../model";
import { state, translationOf } from "./queries";

const readyStock = alias(inventoryTable, "readyStock");

export async function readRecipe(
  tx: Tx | typeof db,
  variantId: string,
): Promise<
  InventoryModel.assemblyResult | PackVariantNotFound | PackNotAssemblable
> {
  const [pack] = await tx
    .select({
      productId: productVariantTable.productId,
      kind: productTable.kind,
      readyStockId: productVariantTable.readyStockId,
      ready: sql<
        number | null
      >`${readyStock.onHand} - ${readyStock.reserved}`.mapWith(Number),
    })
    .from(productVariantTable)
    .innerJoin(productTable, eq(productTable.id, productVariantTable.productId))
    .leftJoin(readyStock, eq(readyStock.id, productVariantTable.readyStockId))
    .where(eq(productVariantTable.id, variantId));
  if (pack?.kind !== "BUNDLE") {
    return new PackVariantNotFound();
  }
  if ((await choiceVariants(tx, [variantId])).length) {
    return new PackNotAssemblable(
      "This pack lets the customer choose: only a fixed pack can be assembled ahead.",
    );
  }
  const stocks = await tx
    .select({
      inventoryId: variantInventoryTable.inventoryId,
      name: inventoryTable.name,
      productName: productTranslationTable.name,
      dimension: inventoryTable.dimension,
      perPack: variantInventoryTable.quantityPerUnit,
      quantity: available.mapWith(Number),
      lowStockAt: inventoryTable.lowStockAt,
      state,
    })
    .from(variantInventoryTable)
    .innerJoin(
      inventoryTable,
      eq(inventoryTable.id, variantInventoryTable.inventoryId),
    )
    .leftJoin(productTranslationTable, translationOf(inventoryTable.productId))
    .where(eq(variantInventoryTable.variantId, variantId))
    .orderBy(asc(inventoryTable.name), asc(inventoryTable.id));
  if (!stocks.length) {
    return new PackNotAssemblable(
      "This pack draws from no tracked stock: there is nothing to assemble it from.",
    );
  }
  return {
    variantId,
    productId: pack.productId,
    readyStockId: pack.readyStockId,
    ready: pack.readyStockId ? pack.ready : null,
    available: Math.min(
      ...stocks.map(({ quantity, perPack }) => Math.floor(quantity / perPack)),
    ),
    stocks,
  };
}

export const shortStocks = (
  { stocks }: InventoryModel.assemblyResult,
  quantity: number,
) => stocks.filter(({ quantity: left, perPack }) => left < perPack * quantity);

export async function lockRecipe(tx: Tx, variantId: string) {
  const seen = await readRecipe(tx, variantId);
  if (seen instanceof Error) {
    return seen;
  }
  const locked = await lockStock(tx, [
    ...seen.stocks.map((stock) => stock.inventoryId),
    ...(seen.readyStockId ? [seen.readyStockId] : []),
  ]);
  await tx
    .select({ id: productVariantTable.id })
    .from(productVariantTable)
    .where(eq(productVariantTable.id, variantId))
    .for("update");
  const recipe = await readRecipe(tx, variantId);
  if (recipe instanceof Error) {
    return recipe;
  }
  const drawn = [
    ...recipe.stocks.map((stock) => stock.inventoryId),
    ...(recipe.readyStockId ? [recipe.readyStockId] : []),
  ];
  return drawn.every((id) => locked.has(id)) ? recipe : RELINKED;
}

export async function readyStockOf(
  tx: Tx,
  { variantId, productId, readyStockId }: InventoryModel.assemblyResult,
) {
  if (readyStockId) {
    return { id: readyStockId, created: false };
  }
  const [named] = await tx
    .select({ name: bundleVariantTranslationTable.name })
    .from(bundleVariantTranslationTable)
    .where(
      and(
        eq(bundleVariantTranslationTable.variantId, variantId),
        inDefaultLocale(bundleVariantTranslationTable),
      ),
    );
  const id = Bun.randomUUIDv7();
  await tx.insert(inventoryTable).values({
    id,
    productId,
    name: `${(named?.name ?? "pack").slice(0, 70)} ready-made ${id.slice(-6)}`,
    dimension: "COUNT",
  });
  await tx
    .update(productVariantTable)
    .set({ readyStockId: id })
    .where(eq(productVariantTable.id, variantId));
  return { id, created: true };
}
