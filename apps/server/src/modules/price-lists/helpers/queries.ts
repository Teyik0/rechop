import type { Tx } from "@rechop/server/lib/db";
import {
  and,
  asc,
  count,
  eq,
  exists,
  gt,
  inArray,
  ne,
  not,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  priceListTable,
  priceTable,
  productTable,
  productVariantTable,
  storeTable,
} from "../../../../drizzle/schema";
import { StoreNotFound } from "../../stores/errors";
import { PUBLISHED_SAMPLE } from "../constants";
import { PriceListUnknown } from "../errors";
import type * as PriceListModel from "../model";

export async function lockPriceLists(
  tx: Pick<Tx, "select">,
  ids: readonly string[],
  { field, held = [] }: { field?: string; held?: readonly string[] } = {},
) {
  const sent = [...new Set(ids)];
  const unique = [...new Set([...sent, ...held])];
  if (!unique.length) {
    return;
  }
  const found = await tx
    .select({ id: priceListTable.id })
    .from(priceListTable)
    .where(inArray(priceListTable.id, unique))
    .orderBy(asc(priceListTable.id))
    .for("key share");
  const known = new Set(found.map(({ id }) => id));
  const missing = sent.filter((id) => !known.has(id));
  return missing.length ? new PriceListUnknown(missing, field) : undefined;
}

export async function missingPriceLists(
  tx: Pick<Tx, "select">,
  ids: readonly string[],
  field?: string,
) {
  const unique = [...new Set(ids)];
  if (!unique.length) {
    return [];
  }
  const found = await tx
    .select({ id: priceListTable.id })
    .from(priceListTable)
    .where(inArray(priceListTable.id, unique));
  const known = new Set(found.map(({ id }) => id));
  const missing = unique.filter((id) => !known.has(id));
  return missing.length ? [new PriceListUnknown(missing, field)] : [];
}

export async function listCurrencies(tx: Pick<Tx, "select">) {
  const lists = await tx
    .select({ id: priceListTable.id, currency: priceListTable.currency })
    .from(priceListTable);
  return new Map(lists.map(({ id, currency }) => [id, currency]));
}

export async function readPriceLists(
  tx: Pick<Tx, "select">,
  id?: string,
): Promise<PriceListModel.priceListResult[]> {
  const lists = await tx
    .select({
      id: priceListTable.id,
      name: priceListTable.name,
      currency: priceListTable.currency,
      createdAt: priceListTable.createdAt,
      updatedAt: priceListTable.updatedAt,
    })
    .from(priceListTable)
    .where(id ? eq(priceListTable.id, id) : undefined)
    .orderBy(asc(priceListTable.createdAt), asc(priceListTable.id));
  const stores = lists.length
    ? await tx
        .select({ id: storeTable.id, priceListId: storeTable.priceListId })
        .from(storeTable)
        .where(
          inArray(
            storeTable.priceListId,
            lists.map((list) => list.id),
          ),
        )
        .orderBy(asc(storeTable.id))
    : [];
  return lists.map((list) => ({
    ...list,
    stores: stores.flatMap(({ id: storeId, priceListId }) =>
      priceListId === list.id ? [storeId] : [],
    ),
  }));
}

export async function storePricing(
  tx: Pick<Tx, "select">,
  storeId: string,
  locked = false,
): Promise<PriceListModel.StorePricing | StoreNotFound> {
  const read = tx
    .select({
      id: storeTable.id,
      priceListId: storeTable.priceListId,
      currency: storeTable.currency,
      assortment: storeTable.assortment,
      stockPoolId: storeTable.stockPoolId,
    })
    .from(storeTable)
    .where(eq(storeTable.id, storeId));
  const [store] = locked ? await read.for("share") : await read;
  if (!store) {
    return new StoreNotFound();
  }
  if (locked) {
    await lockPriceLists(tx, [store.priceListId]);
  }
  return store;
}

export async function lockPricedVariants(
  tx: Pick<Tx, "select">,
  priceListId: string,
) {
  await tx
    .select({ id: productVariantTable.id })
    .from(productVariantTable)
    .innerJoin(
      priceTable,
      and(
        eq(priceTable.variantId, productVariantTable.id),
        eq(priceTable.priceListId, priceListId),
      ),
    )
    .orderBy(asc(productVariantTable.id))
    .for("key share", { of: productVariantTable });
}

const pricedProducts = (tx: Pick<Tx, "select">, priceListId: string) =>
  tx
    .select({ id: productVariantTable.productId })
    .from(productVariantTable)
    .innerJoin(
      priceTable,
      and(
        eq(priceTable.variantId, productVariantTable.id),
        eq(priceTable.priceListId, priceListId),
      ),
    );

export async function lockPricedProducts(
  tx: Pick<Tx, "select">,
  priceListId: string,
) {
  await tx
    .select({ id: productTable.id })
    .from(productTable)
    .where(inArray(productTable.id, pricedProducts(tx, priceListId)))
    .orderBy(asc(productTable.id))
    .for("no key update");
}

export async function bumpPricedProducts(
  tx: Pick<Tx, "select" | "update">,
  priceListId: string,
) {
  await tx
    .update(productTable)
    .set({ version: sql`${productTable.version} + 1` })
    .where(inArray(productTable.id, pricedProducts(tx, priceListId)));
}

export async function publishedOnlyIn(
  tx: Pick<Tx, "select">,
  priceListId: string,
) {
  const other = alias(priceTable, "other");
  const sibling = alias(productVariantTable, "sibling");
  const alone = and(
    eq(productTable.status, "PUBLISHED"),
    inArray(productTable.id, pricedProducts(tx, priceListId)),
    not(
      exists(
        tx
          .select({ id: other.variantId })
          .from(other)
          .innerJoin(sibling, eq(sibling.id, other.variantId))
          .where(
            and(
              eq(sibling.productId, productTable.id),
              ne(other.priceListId, priceListId),
              gt(other.amount, 0),
            ),
          ),
      ),
    ),
  );
  const [total] = await tx
    .select({ count: count() })
    .from(productTable)
    .where(alone);
  const sample = await tx
    .select({ id: productTable.id })
    .from(productTable)
    .where(alone)
    .orderBy(asc(productTable.id))
    .limit(PUBLISHED_SAMPLE);
  return { count: total?.count ?? 0, ids: sample.map(({ id }) => id) };
}
