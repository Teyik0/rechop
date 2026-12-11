import type { Tx } from "@spice-world/server/lib/db";
import type { SQL, SQLWrapper } from "drizzle-orm";
import {
  and,
  count,
  countDistinct,
  eq,
  ilike,
  isNotNull,
  isNull,
  or,
  sql,
} from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { QueryBuilder, unionAll } from "drizzle-orm/pg-core";

import {
  imageTable,
  inventoryTable,
  productTranslationTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { inDefaultLocale } from "../../locales/helpers/queries";
import { available } from "../../products/helpers/listing";
import { drawsReady } from "../../products/helpers/ready";
import { likePattern } from "../../shared";
import { URGENCY } from "../constants";
import type * as InventoryModel from "../model";

export const { productId, urgency } = inventoryTable;
export const state = sql<
  InventoryModel.inventoryResult["state"]
>`case ${urgency} when 0 then 'out' when 1 then 'low' else 'in' end`;
export const inState = (value: keyof typeof URGENCY) =>
  eq(urgency, URGENCY[value]);
export const tally = (where: SQL | undefined = sql`true`) =>
  sql<number>`(count(*) filter (where ${where ?? sql`true`}))::int`;

export const translationOf = (owner: AnyPgColumn) =>
  and(
    eq(productTranslationTable.productId, owner),
    inDefaultLocale(productTranslationTable),
  );

export const named = (name?: string) => {
  if (!name) {
    return;
  }
  const pattern = likePattern(name);
  return or(
    ilike(inventoryTable.name, pattern),
    sql`${productId} = any(array(${new QueryBuilder()
      .select({ id: productTranslationTable.productId })
      .from(productTranslationTable)
      .where(
        and(
          inDefaultLocale(productTranslationTable),
          ilike(productTranslationTable.name, pattern),
        ),
      )}))`,
  );
};
export const owned = (owner?: InventoryModel.facetsQuery["owner"]) =>
  owner && (owner === "shared" ? isNull(productId) : isNotNull(productId));
export const onSale = (sale?: InventoryModel.facetsQuery["sale"]) =>
  sale && eq(inventoryTable.selling, sale === "selling");

export const consumers = (inventoryId: SQLWrapper) =>
  unionAll(
    new QueryBuilder()
      .select({
        productId: variantInventoryTable.productId,
        variantId: variantInventoryTable.variantId,
        quantityPerUnit: variantInventoryTable.quantityPerUnit,
      })
      .from(variantInventoryTable)
      .where(eq(variantInventoryTable.inventoryId, inventoryId)),
    new QueryBuilder()
      .select({
        productId: productVariantTable.productId,
        variantId: productVariantTable.id,
        quantityPerUnit: sql<number>`1`.mapWith(Number).as("quantityPerUnit"),
      })
      .from(productVariantTable)
      .where(drawsReady(inventoryId)),
  ).as("consumers");

const drawing = consumers(inventoryTable.id);
const usedBy = new QueryBuilder()
  .select({
    products: countDistinct(drawing.productId).as("products"),
    variants: count().as("variants"),
  })
  .from(drawing)
  .as("usedBy");

export const coverOf = (owner: AnyPgColumn) =>
  new QueryBuilder()
    .select({ urlThumb: imageTable.urlThumb })
    .from(imageTable)
    .where(and(eq(imageTable.productId, owner), eq(imageTable.position, 0)))
    .limit(1)
    .as("cover");
const stockCover = coverOf(productId);

export const stocks = (tx: Pick<Tx, "select">) =>
  tx
    .select({
      id: inventoryTable.id,
      productId,
      productName: productTranslationTable.name,
      productSlug: productTranslationTable.slug,
      productImg: stockCover.urlThumb,
      name: inventoryTable.name,
      dimension: inventoryTable.dimension,
      quantity: available.mapWith(Number),
      reserved: inventoryTable.reserved,
      lowStockAt: inventoryTable.lowStockAt,
      maxPerUnit: inventoryTable.maxPerUnit,
      state,
      selling: inventoryTable.selling,
      usedBy: { products: usedBy.products, variants: usedBy.variants },
    })
    .from(inventoryTable)
    .leftJoin(productTranslationTable, translationOf(productId))
    .leftJoinLateral(stockCover, sql`true`)
    .crossJoinLateral(usedBy)
    .$dynamic();

export async function find(id: string, tx: Pick<Tx, "select">) {
  const [stock] = await stocks(tx).where(eq(inventoryTable.id, id));
  return stock as InventoryModel.inventoryResult | undefined;
}
