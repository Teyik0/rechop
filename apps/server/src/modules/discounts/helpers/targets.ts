import { db } from "@spice-world/server/lib/db";
import type { Tx } from "@spice-world/server/lib/db";
import type { AnyColumn, SQL } from "drizzle-orm";
import { and, asc, eq, ilike, inArray, isNotNull, sql } from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { alias, union } from "drizzle-orm/pg-core";

import {
  categoryTranslationTable,
  collectionProductTable,
  collectionTranslationTable,
  discountTargetTable,
  inventoryTable,
  productTable,
  productTranslationTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import { defaultLocale, inDefaultLocale } from "../../locales/helpers/queries";
import { variantLabel } from "../../products/helpers/variants";
import { likePattern } from "../../shared";
import { targetTables, TRIGRAM_LENGTH } from "../constants";
import type * as DiscountModel from "../model";

const ownerProduct = alias(productTranslationTable, "ownerProduct");
const stockOwner = alias(productTranslationTable, "stockOwner");
const label = variantLabel(sql`${defaultLocale}`);
const productText = (
  table: { productId: AnyColumn; locale: AnyPgColumn },
  id: AnyColumn,
) => and(eq(table.productId, id), inDefaultLocale(table));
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
      role: discountTargetTable.role,
      id: sql<string>`coalesce(${discountTargetTable.productId}, ${discountTargetTable.variantId}, ${discountTargetTable.categoryId}, ${discountTargetTable.collectionId}, ${discountTargetTable.inventoryId})`,
      name: sql<string>`coalesce(${productTranslationTable.name}, ${ownerProduct.name}, ${categoryTranslationTable.name}, ${collectionTranslationTable.name}, ${inventoryTable.name})`,
      detail: sql<
        string | null
      >`case when ${discountTargetTable.variantId} is not null then coalesce(${label}, ${productVariantTable.sku})
        when ${discountTargetTable.inventoryId} is not null then coalesce(${stockOwner.name}, 'Shared') end`,
    })
    .from(discountTargetTable)
    .leftJoin(
      productTranslationTable,
      productText(productTranslationTable, discountTargetTable.productId),
    )
    .leftJoin(
      productVariantTable,
      eq(productVariantTable.id, discountTargetTable.variantId),
    )
    .leftJoin(
      ownerProduct,
      productText(ownerProduct, productVariantTable.productId),
    )
    .leftJoin(
      categoryTranslationTable,
      and(
        eq(categoryTranslationTable.categoryId, discountTargetTable.categoryId),
        inDefaultLocale(categoryTranslationTable),
      ),
    )
    .leftJoin(
      collectionTranslationTable,
      and(
        eq(
          collectionTranslationTable.collectionId,
          discountTargetTable.collectionId,
        ),
        inDefaultLocale(collectionTranslationTable),
      ),
    )
    .leftJoin(
      inventoryTable,
      eq(inventoryTable.id, discountTargetTable.inventoryId),
    )
    .leftJoin(stockOwner, productText(stockOwner, inventoryTable.productId))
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
          .innerJoin(
            productTable,
            eq(productTable.id, variantInventoryTable.productId),
          )
          .where(
            and(
              eq(productTable.kind, "SINGLE"),
              inArray(
                variantInventoryTable.inventoryId,
                targeted(discountTargetTable.inventoryId),
              ),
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

const namedMatches = (pattern: string) =>
  db
    .select({
      productId: productTranslationTable.productId,
      name: productTranslationTable.name,
    })
    .from(productTranslationTable)
    .where(
      and(
        inDefaultLocale(productTranslationTable),
        ilike(productTranslationTable.name, pattern),
      ),
    );

const namedTable = sql.identifier("named");
const named = {
  productId: sql<string>`${namedTable}.${sql.identifier("productId")}`,
  name: sql<string>`${namedTable}.${sql.identifier("name")}`,
};

const namedProducts = (q: string, pattern: string) =>
  q.length < TRIGRAM_LENGTH
    ? sql`(${namedMatches(pattern)}) ${namedTable}`
    : sql`(${namedMatches(pattern)} offset 0) ${namedTable}`;

const variantHits = (q: string, pattern: string) => {
  const detail = sql<
    string | null
  >`coalesce(${label}, ${productVariantTable.sku})`.as("detail");
  return union(
    db
      .select({
        id: productVariantTable.id,
        name: named.name.as("name"),
        detail,
      })
      .from(namedProducts(q, pattern))
      .innerJoin(
        productVariantTable,
        eq(productVariantTable.productId, named.productId),
      )
      .orderBy(asc(named.name), asc(productVariantTable.id))
      .limit(8),
    db
      .select({
        id: productVariantTable.id,
        name: productTranslationTable.name,
        detail,
      })
      .from(productVariantTable)
      .innerJoin(
        productTranslationTable,
        productText(productTranslationTable, productVariantTable.productId),
      )
      .where(ilike(productVariantTable.sku, pattern))
      .orderBy(asc(productTranslationTable.name), asc(productVariantTable.id))
      .limit(8),
  ).as("hits");
};

export const searchTargets = (q: string) => {
  const pattern = likePattern(q);
  const hits = variantHits(q, pattern);
  return [
    db
      .select({
        type: sql<DiscountModel.targetType>`'product'`,
        id: productTable.id,
        name: named.name,
        detail: categoryTranslationTable.name,
      })
      .from(namedProducts(q, pattern))
      .innerJoin(productTable, eq(productTable.id, named.productId))
      .leftJoin(
        categoryTranslationTable,
        and(
          eq(categoryTranslationTable.categoryId, productTable.categoryId),
          inDefaultLocale(categoryTranslationTable),
        ),
      )
      .orderBy(asc(named.name))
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
        id: categoryTranslationTable.categoryId,
        name: categoryTranslationTable.name,
        detail: sql<string | null>`null`,
      })
      .from(categoryTranslationTable)
      .where(
        and(
          inDefaultLocale(categoryTranslationTable),
          ilike(categoryTranslationTable.name, pattern),
        ),
      )
      .orderBy(asc(categoryTranslationTable.name))
      .limit(5),
    db
      .select({
        type: sql<DiscountModel.targetType>`'collection'`,
        id: collectionTranslationTable.collectionId,
        name: collectionTranslationTable.name,
        detail: sql<string | null>`null`,
      })
      .from(collectionTranslationTable)
      .where(
        and(
          inDefaultLocale(collectionTranslationTable),
          ilike(collectionTranslationTable.name, pattern),
        ),
      )
      .orderBy(asc(collectionTranslationTable.name))
      .limit(5),
    db
      .select({
        type: sql<DiscountModel.targetType>`'inventory'`,
        id: inventoryTable.id,
        name: inventoryTable.name,
        detail: sql<
          string | null
        >`coalesce(${productTranslationTable.name}, 'Shared')`,
      })
      .from(inventoryTable)
      .leftJoin(
        productTranslationTable,
        productText(productTranslationTable, inventoryTable.productId),
      )
      .where(ilike(inventoryTable.name, pattern))
      .orderBy(asc(inventoryTable.name))
      .limit(5),
  ];
};
