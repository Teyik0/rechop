import { db } from "@spice-world/server/lib/db";
import type { Tx } from "@spice-world/server/lib/db";
import type { AnyColumn, SQL } from "drizzle-orm";
import { and, asc, eq, ilike, inArray, isNotNull, sql } from "drizzle-orm";
import { alias, union } from "drizzle-orm/pg-core";

import {
  categoryTable,
  collectionProductTable,
  collectionTable,
  discountTargetTable,
  inventoryTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { variantLabel } from "../../products/helpers/variants";
import { likePattern } from "../../shared";
import { targetTables } from "../constants";
import type * as DiscountModel from "../model";

const ownerProduct = alias(productTable, "ownerProduct");
const stockOwner = alias(productTable, "stockOwner");
const targetType = sql<DiscountModel.targetType>`case
  when ${discountTargetTable.productId} is not null then 'product'
  when ${discountTargetTable.variantId} is not null then 'variant'
  when ${discountTargetTable.categoryId} is not null then 'category'
  when ${discountTargetTable.collectionId} is not null then 'collection'
  else 'inventory' end`;

export const labeledTargets = (tx: Tx | typeof db, discountIds: string[]) =>
  tx
    .select({
      discountId: discountTargetTable.discountId,
      type: targetType,
      id: sql<string>`coalesce(${discountTargetTable.productId}, ${discountTargetTable.variantId}, ${discountTargetTable.categoryId}, ${discountTargetTable.collectionId}, ${discountTargetTable.inventoryId})`,
      name: sql<string>`coalesce(${productTable.name}, ${ownerProduct.name}, ${categoryTable.name}, ${collectionTable.name}, ${inventoryTable.name})`,
      detail: sql<
        string | null
      >`case when ${discountTargetTable.variantId} is not null then coalesce(${variantLabel}, ${productVariantTable.sku})
        when ${discountTargetTable.inventoryId} is not null then coalesce(${stockOwner.name}, 'Shared') end`,
    })
    .from(discountTargetTable)
    .leftJoin(productTable, eq(productTable.id, discountTargetTable.productId))
    .leftJoin(
      productVariantTable,
      eq(productVariantTable.id, discountTargetTable.variantId),
    )
    .leftJoin(ownerProduct, eq(ownerProduct.id, productVariantTable.productId))
    .leftJoin(
      categoryTable,
      eq(categoryTable.id, discountTargetTable.categoryId),
    )
    .leftJoin(
      collectionTable,
      eq(collectionTable.id, discountTargetTable.collectionId),
    )
    .leftJoin(
      inventoryTable,
      eq(inventoryTable.id, discountTargetTable.inventoryId),
    )
    .leftJoin(stockOwner, eq(stockOwner.id, inventoryTable.productId))
    .where(inArray(discountTargetTable.discountId, discountIds))
    .orderBy(asc(discountTargetTable.id));

export const eligibleVariants = (tx: Tx | typeof db, discountId: string) => {
  const targeted = (column: AnyColumn) =>
    tx
      .select({ id: sql`${column}` })
      .from(discountTargetTable)
      .where(
        and(eq(discountTargetTable.discountId, discountId), isNotNull(column)),
      );
  const variants = (where: SQL) =>
    tx
      .select({
        id: productVariantTable.id,
        productId: productVariantTable.productId,
      })
      .from(productVariantTable)
      .where(where);
  return union(
    variants(
      inArray(productVariantTable.id, targeted(discountTargetTable.variantId)),
    ),
    variants(
      inArray(
        productVariantTable.productId,
        targeted(discountTargetTable.productId),
      ),
    ),
    variants(
      inArray(
        productVariantTable.productId,
        tx
          .select({ id: productTable.id })
          .from(productTable)
          .where(
            inArray(
              productTable.categoryId,
              targeted(discountTargetTable.categoryId),
            ),
          ),
      ),
    ),
    variants(
      inArray(
        productVariantTable.productId,
        tx
          .select({ id: collectionProductTable.productId })
          .from(collectionProductTable)
          .where(
            inArray(
              collectionProductTable.collectionId,
              targeted(discountTargetTable.collectionId),
            ),
          ),
      ),
    ),
    variants(
      inArray(
        productVariantTable.id,
        tx
          .select({ id: variantInventoryTable.variantId })
          .from(variantInventoryTable)
          .where(
            inArray(
              variantInventoryTable.inventoryId,
              targeted(discountTargetTable.inventoryId),
            ),
          ),
      ),
    ),
  ).as("eligible");
};

export async function setTargets(
  tx: Tx,
  discountId: string,
  targets: DiscountModel.target[],
) {
  await tx
    .delete(discountTargetTable)
    .where(eq(discountTargetTable.discountId, discountId));
  if (targets.length) {
    await tx.insert(discountTargetTable).values(
      targets.map((target) => ({
        id: Bun.randomUUIDv7(),
        discountId,
        ...target,
      })),
    );
  }
}

export async function lockTargets(tx: Tx, targets: DiscountModel.target[]) {
  for (const [table, key] of targetTables) {
    const ids = targets.flatMap((target) =>
      key in target ? [(target as Record<typeof key, string>)[key]] : [],
    );
    if (ids.length) {
      // biome-ignore lint/performance/noAwaitInLoops: locks are taken one table after another, in the shared order
      await tx
        .select({ id: table.id })
        .from(table)
        .where(inArray(table.id, ids))
        .orderBy(asc(table.id))
        .for("key share");
    }
  }
}

const variantHits = (pattern: string) => {
  const matching = (where: SQL) =>
    db
      .select({
        id: productVariantTable.id,
        name: productTable.name,
        detail: sql<
          string | null
        >`coalesce(${variantLabel}, ${productVariantTable.sku})`.as("detail"),
      })
      .from(productVariantTable)
      .innerJoin(
        productTable,
        eq(productTable.id, productVariantTable.productId),
      )
      .where(where)
      .orderBy(asc(productTable.name), asc(productVariantTable.id))
      .limit(8);
  return union(
    matching(ilike(productTable.name, pattern)),
    matching(ilike(productVariantTable.sku, pattern)),
  ).as("hits");
};

export const searchTargets = (q: string) => {
  const pattern = likePattern(q);
  const hits = variantHits(pattern);
  return [
    db
      .select({
        type: sql<DiscountModel.targetType>`'product'`,
        id: productTable.id,
        name: productTable.name,
        detail: categoryTable.name,
      })
      .from(productTable)
      .innerJoin(categoryTable, eq(categoryTable.id, productTable.categoryId))
      .where(ilike(productTable.name, pattern))
      .orderBy(asc(productTable.name))
      .limit(5),
    db
      .select({
        type: sql<DiscountModel.targetType>`'variant'`,
        id: hits.id,
        name: hits.name,
        detail: hits.detail,
      })
      .from(hits)
      .orderBy(asc(hits.name), asc(hits.id))
      .limit(8),
    db
      .select({
        type: sql<DiscountModel.targetType>`'category'`,
        id: categoryTable.id,
        name: categoryTable.name,
        detail: sql<string | null>`null`,
      })
      .from(categoryTable)
      .where(ilike(categoryTable.name, pattern))
      .orderBy(asc(categoryTable.name))
      .limit(5),
    db
      .select({
        type: sql<DiscountModel.targetType>`'collection'`,
        id: collectionTable.id,
        name: collectionTable.name,
        detail: sql<string | null>`null`,
      })
      .from(collectionTable)
      .where(ilike(collectionTable.name, pattern))
      .orderBy(asc(collectionTable.name))
      .limit(5),
    db
      .select({
        type: sql<DiscountModel.targetType>`'inventory'`,
        id: inventoryTable.id,
        name: inventoryTable.name,
        detail: sql<string | null>`coalesce(${productTable.name}, 'Shared')`,
      })
      .from(inventoryTable)
      .leftJoin(productTable, eq(productTable.id, inventoryTable.productId))
      .where(ilike(inventoryTable.name, pattern))
      .orderBy(asc(inventoryTable.name))
      .limit(5),
  ];
};
