import { db } from "@spice-world/server/lib/db";
import type { Tx } from "@spice-world/server/lib/db";
import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { SQL, SQLWrapper } from "drizzle-orm";

import {
  attributeValueToProductVariantTable,
  attributeValueTranslationTable,
  bundleItemTable,
  orderItemTable,
  orderTable,
  productVariantTable,
  variantInventoryTable,
} from "../../../../drizzle/schema";
import type { languageCode } from "../../locales/model";
import { VariantReserved } from "../errors";
import type * as ProductModel from "../model";

export type StockRefs = Map<string, string>;

export const variantLabel = (
  locale: languageCode | SQL,
  variantId: SQLWrapper = productVariantTable.id,
) =>
  sql<string | null>`${db
    .select({
      label: sql`string_agg(${attributeValueTranslationTable.value}, ' · ' order by ${attributeValueTranslationTable.attributeValueId})`,
    })
    .from(attributeValueToProductVariantTable)
    .innerJoin(
      attributeValueTranslationTable,
      and(
        eq(
          attributeValueTranslationTable.attributeValueId,
          attributeValueToProductVariantTable.a,
        ),
        eq(attributeValueTranslationTable.locale, locale),
      ),
    )
    .where(eq(attributeValueToProductVariantTable.b, variantId))}`;

export async function linkAttributeValues(
  tx: Tx,
  variants: { id: string; attributeValueIds?: string[] }[],
) {
  const links = variants.flatMap(({ id, attributeValueIds = [] }) =>
    attributeValueIds.map((valueId) => ({ a: valueId, b: id })),
  );
  if (links.length) {
    await tx.insert(attributeValueToProductVariantTable).values(links);
  }
}

export async function unlinkAttributeValues(tx: Tx, variantIds: string[]) {
  await tx
    .delete(attributeValueToProductVariantTable)
    .where(inArray(attributeValueToProductVariantTable.b, variantIds));
}

export async function linkStock(
  tx: Tx,
  productId: string,
  variants: { id: string; stock?: ProductModel.stockLink[] | null }[],
  refs: StockRefs,
) {
  const links = variants.flatMap(({ id, stock }) =>
    (stock ?? []).map((link) => ({
      variantId: id,
      productId,
      inventoryId:
        "ref" in link ? (refs.get(link.ref) as string) : link.inventoryId,
      quantityPerUnit: link.quantityPerUnit,
    })),
  );
  if (links.length) {
    await tx.insert(variantInventoryTable).values(links);
  }
}

export async function linkItems(
  tx: Tx,
  productId: string,
  variants: { id: string; items?: ProductModel.bundleItem[] }[],
  owners: Map<string, string>,
) {
  const rows = variants.flatMap(({ id, items }) =>
    (items ?? []).map(({ variantId, quantity }, position) => ({
      variantId: id,
      productId,
      itemId: variantId,
      itemProductId: owners.get(variantId) as string,
      quantity,
      position,
    })),
  );
  if (rows.length) {
    await tx.insert(bundleItemTable).values(rows);
  }
}

export async function insertVariants(
  tx: Tx,
  productId: string,
  variants: NonNullable<ProductModel.variantOperations["create"]>,
  refs: StockRefs,
  owners: Map<string, string>,
) {
  const rows = variants.map((variant) => ({
    ...variant,
    id: Bun.randomUUIDv7(),
    productId,
  }));
  if (!rows.length) {
    return;
  }
  await tx
    .insert(productVariantTable)
    .values(rows.map(({ attributeValueIds, stock, items, ...row }) => row));
  await linkAttributeValues(tx, rows);
  await linkStock(tx, productId, rows, refs);
  await linkItems(tx, productId, rows, owners);
}

export async function pendingVariants(tx: Tx, variantIds: string[]) {
  const pending = variantIds.length
    ? await tx
        .selectDistinct({ variantId: orderItemTable.variantId })
        .from(orderItemTable)
        .innerJoin(orderTable, eq(orderTable.id, orderItemTable.orderId))
        .where(
          and(
            inArray(orderItemTable.variantId, variantIds),
            eq(orderTable.status, "PENDING"),
          ),
        )
    : [];
  return new Set(pending.map(({ variantId }) => variantId));
}

export async function lockVariants(tx: Tx, where: SQL | undefined) {
  return await tx
    .select({
      id: productVariantTable.id,
      productId: productVariantTable.productId,
    })
    .from(productVariantTable)
    .where(where)
    .orderBy(asc(productVariantTable.id))
    .for("update");
}

export function reservedConflict(
  reserved: Set<string | null>,
  deleted: string[] = [],
  relabeled: string[] = [],
) {
  const variantId = deleted.find((id) => reserved.has(id));
  if (variantId) {
    return new VariantReserved(
      `Pending orders reserve variant ${variantId}: it can be deleted once they are paid or cancelled`,
    );
  }
  return relabeledConflict(reserved, relabeled);
}

function relabeledConflict(reserved: Set<string | null>, relabeled: string[]) {
  const variantId = relabeled.find((id) => reserved.has(id));
  if (variantId) {
    return new VariantReserved(
      `Pending orders reserve variant ${variantId}: its attribute values can change once they are paid or cancelled`,
    );
  }
}

export async function updateVariants(
  tx: Tx,
  updates: NonNullable<ProductModel.variantOperations["update"]>,
) {
  for (const { id, price, sku, currency } of updates) {
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    await tx
      .update(productVariantTable)
      .set({ price, sku, currency, updatedAt: sql`CURRENT_TIMESTAMP` })
      .where(eq(productVariantTable.id, id));
  }
  const restocked = updates.filter(({ stock }) => stock !== undefined);
  if (restocked.length) {
    await tx.delete(variantInventoryTable).where(
      inArray(
        variantInventoryTable.variantId,
        restocked.map(({ id }) => id),
      ),
    );
  }
  const refilled = updates.filter(({ items }) => items !== undefined);
  if (refilled.length) {
    await tx.delete(bundleItemTable).where(
      inArray(
        bundleItemTable.variantId,
        refilled.map(({ id }) => id),
      ),
    );
  }
  return { restocked, refilled };
}
