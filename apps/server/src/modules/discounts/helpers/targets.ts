import type { Tx } from "@spice-world/server/lib/db";
import type { AnyColumn } from "drizzle-orm";
import {
  and,
  asc,
  count,
  eq,
  exists,
  gt,
  ilike,
  inArray,
  or,
  sql,
} from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { alias, QueryBuilder, union } from "drizzle-orm/pg-core";

import {
  bundleSlotOptionTable,
  bundleSlotTable,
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
import { DiscountGiftInvalid, DiscountTargetNotFound } from "../errors";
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

export const labeledTargets = (tx: Tx, discountIds: string[]) =>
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

export const targetedVariants = (
  tx: Tx,
  discountIds: string[],
  variantIds?: string[],
) => {
  const matched = () =>
    tx
      .select({
        discountId: discountTargetTable.discountId,
        role: discountTargetTable.role,
        variantId: productVariantTable.id,
        productId: productVariantTable.productId,
      })
      .from(discountTargetTable);
  const scope = and(
    inArray(discountTargetTable.discountId, discountIds),
    variantIds ? inArray(productVariantTable.id, variantIds) : undefined,
  );
  return union(
    matched()
      .innerJoin(
        productVariantTable,
        eq(productVariantTable.id, discountTargetTable.variantId),
      )
      .where(scope),
    matched()
      .innerJoin(
        productVariantTable,
        eq(productVariantTable.productId, discountTargetTable.productId),
      )
      .where(scope),
    matched()
      .innerJoin(
        productTable,
        eq(productTable.categoryId, discountTargetTable.categoryId),
      )
      .innerJoin(
        productVariantTable,
        eq(productVariantTable.productId, productTable.id),
      )
      .where(scope),
    matched()
      .innerJoin(
        collectionProductTable,
        eq(
          collectionProductTable.collectionId,
          discountTargetTable.collectionId,
        ),
      )
      .innerJoin(
        productVariantTable,
        eq(productVariantTable.productId, collectionProductTable.productId),
      )
      .where(scope),
    matched()
      .innerJoin(
        variantInventoryTable,
        eq(variantInventoryTable.inventoryId, discountTargetTable.inventoryId),
      )
      .innerJoin(
        productTable,
        and(
          eq(productTable.id, variantInventoryTable.productId),
          eq(productTable.kind, "SINGLE"),
        ),
      )
      .innerJoin(
        productVariantTable,
        eq(productVariantTable.id, variantInventoryTable.variantId),
      )
      .where(scope),
  ).as("targeted");
};

export const eligibleVariants = (tx: Tx, discountId: string) => {
  const targeted = targetedVariants(tx, [discountId]);
  return tx
    .selectDistinct({ id: targeted.variantId, productId: targeted.productId })
    .from(targeted)
    .as("eligible");
};

export async function giftProblem(
  tx: Tx,
  { gift, targets = [] }: { gift?: boolean; targets?: DiscountModel.target[] },
) {
  const [get] = targets.filter(({ role }) => role === "GET");
  if (!(gift && get && "variantId" in get)) {
    return;
  }
  const choiceSlots = tx
    .select({ id: bundleSlotOptionTable.slotId })
    .from(bundleSlotOptionTable)
    .innerJoin(
      bundleSlotTable,
      eq(bundleSlotTable.id, bundleSlotOptionTable.slotId),
    )
    .where(eq(bundleSlotTable.bundleVariantId, get.variantId))
    .groupBy(bundleSlotOptionTable.slotId)
    .having(
      or(
        gt(count(), 1),
        sql`bool_or(${bundleSlotOptionTable.collectionId} is not null)`,
      ),
    );
  const [variant] = await tx
    .select({
      bundleOnly: productVariantTable.bundleOnly,
      choice: sql<boolean>`${exists(choiceSlots)}`,
    })
    .from(productVariantTable)
    .where(eq(productVariantTable.id, get.variantId));
  return variant?.bundleOnly || variant?.choice
    ? new DiscountGiftInvalid()
    : undefined;
}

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
  let missing = false;
  for (const [table, key] of targetTables) {
    const ids = targets.flatMap((target) =>
      key in target ? [(target as Record<typeof key, string>)[key]] : [],
    );
    if (ids.length) {
      // biome-ignore lint/performance/noAwaitInLoops: locks are taken one table after another, in the shared order
      const found = await tx
        .select({ id: table.id })
        .from(table)
        .where(inArray(table.id, ids))
        .orderBy(asc(table.id))
        .for("key share");
      missing ||= found.length < new Set(ids).size;
    }
  }
  return missing ? new DiscountTargetNotFound() : undefined;
}

const namedMatches = (pattern: string) =>
  new QueryBuilder()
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
    new QueryBuilder()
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
    new QueryBuilder()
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

export const searchTargets = (tx: Tx, q: string) => {
  const pattern = likePattern(q);
  const hits = variantHits(q, pattern);
  return [
    tx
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
    tx
      .select({
        type: sql<DiscountModel.targetType>`'variant'`,
        id: hits.id,
        name: hits.name,
        detail: hits.detail,
      })
      .from(hits)
      .orderBy(asc(hits.name), asc(hits.id))
      .limit(8),
    tx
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
    tx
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
    tx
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
