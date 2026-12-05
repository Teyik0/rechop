import type { Tx } from "@spice-world/server/lib/db";
import { db } from "@spice-world/server/lib/db";
import type { SQL } from "drizzle-orm";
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

import {
  imageTable,
  inventoryTable,
  productTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { available } from "../../products/helpers/listing";
import { likePattern } from "../../shared";
import { URGENCY } from "../constants";
import type * as InventoryModel from "../model";

export const { productId, urgency } = inventoryTable;
const state = sql<
  InventoryModel.inventoryResult["state"]
>`case ${urgency} when 0 then 'out' when 1 then 'low' else 'in' end`;
export const inState = (value: keyof typeof URGENCY) =>
  eq(urgency, URGENCY[value]);
export const tally = (where: SQL | undefined = sql`true`) =>
  sql<number>`(count(*) filter (where ${where ?? sql`true`}))::int`;

export const named = (name?: string) => {
  if (!name) {
    return;
  }
  const pattern = likePattern(name);
  return or(
    ilike(inventoryTable.name, pattern),
    sql`${productId} = any(array(${db
      .select({ id: productTable.id })
      .from(productTable)
      .where(ilike(productTable.name, pattern))}))`,
  );
};
export const owned = (owner?: InventoryModel.facetsQuery["owner"]) =>
  owner && (owner === "shared" ? isNull(productId) : isNotNull(productId));
export const onSale = (sale?: InventoryModel.facetsQuery["sale"]) =>
  sale && eq(inventoryTable.selling, sale === "selling");

const usedBy = db
  .select({
    products: countDistinct(variantInventoryTable.productId).as("products"),
    variants: count().as("variants"),
  })
  .from(variantInventoryTable)
  .where(eq(variantInventoryTable.inventoryId, inventoryTable.id))
  .as("usedBy");

export const cover = db
  .select({ urlThumb: imageTable.urlThumb })
  .from(imageTable)
  .where(
    and(eq(imageTable.productId, productTable.id), eq(imageTable.position, 0)),
  )
  .limit(1)
  .as("cover");

export const stocks = (tx: Tx | typeof db = db) =>
  tx
    .select({
      id: inventoryTable.id,
      productId,
      productName: productTable.name,
      productSlug: productTable.slug,
      productImg: cover.urlThumb,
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
    .leftJoin(productTable, eq(productTable.id, productId))
    .leftJoinLateral(cover, sql`true`)
    .crossJoinLateral(usedBy)
    .$dynamic();

export async function find(id: string, tx: Tx | typeof db = db) {
  const [stock] = await stocks(tx).where(eq(inventoryTable.id, id));
  return stock as InventoryModel.inventoryResult | undefined;
}
