import type { Tx } from "@rechop/server/lib/db";
import {
  and,
  asc,
  count,
  eq,
  exists,
  gt,
  inArray,
  isNotNull,
  lte,
  ne,
  not,
  notInArray,
  sql,
} from "drizzle-orm";
import type { AnyPgColumn } from "drizzle-orm/pg-core";
import { alias } from "drizzle-orm/pg-core";
import type { HTTPError } from "elysia";

import {
  bundleSlotOptionTable,
  bundleSlotTable,
  collectionProductTable,
  priceListTable,
  priceTable,
  productTable,
  productVariantTable,
  storeTable,
} from "../../../../drizzle/schema";
import { patchProblem } from "../../errors";
import { StoreNotFound, StoreUnknown } from "../../stores/errors";
import { PRICE_BATCH, PUBLISHED_SAMPLE } from "../constants";
import type * as PriceListModel from "../model";
import type { PricedVariants, StoreLists } from "./prices";
import { pricedStores, priceEditProblems, sharedPriceProblems } from "./prices";

export async function lockPriceLists(
  tx: Pick<Tx, "select">,
  ids: readonly string[],
) {
  const unique = [...new Set(ids)];
  if (unique.length) {
    await tx
      .select({ id: priceListTable.id })
      .from(priceListTable)
      .where(inArray(priceListTable.id, unique))
      .orderBy(asc(priceListTable.id))
      .for("key share");
  }
}

export async function lockPricedStores(
  tx: Pick<Tx, "select">,
  variants: PricedVariants = {},
  held: readonly string[] = [],
): Promise<StoreLists | HTTPError> {
  const ids = pricedStores(variants);
  const locked = [...new Set([...ids, ...held])];
  if (!locked.length) {
    return new Map();
  }
  const stores = await tx
    .select({ id: storeTable.id, priceListId: storeTable.priceListId })
    .from(storeTable)
    .where(inArray(storeTable.id, locked))
    .orderBy(asc(storeTable.id))
    .for("share");
  const found = new Map(stores.map(({ id, priceListId }) => [id, priceListId]));
  const missing = ids.filter((id) => !found.has(id));
  if (missing.length) {
    return new StoreUnknown(missing);
  }
  await lockPriceLists(tx, [...found.values()]);
  const lists: StoreLists = new Map(
    ids.flatMap((id) => {
      const priceListId = found.get(id);
      return priceListId ? [[id, priceListId] as const] : [];
    }),
  );
  const [conflict, ...more] = [
    ...sharedPriceProblems(variants, lists),
    ...(await savedPriceProblems(tx, lists, variants.update)),
  ];
  return conflict ? patchProblem([conflict, ...more]) : lists;
}

async function savedPriceProblems(
  tx: Pick<Tx, "select">,
  lists: StoreLists,
  update: PricedVariants["update"] = [],
) {
  const edits = update.flatMap(({ id, prices }) =>
    prices ? [{ id, prices }] : [],
  );
  if (!edits.length) {
    return [];
  }
  const saved = await tx
    .select({
      variantId: productVariantTable.id,
      priceListId: priceTable.priceListId,
      amount: priceTable.amount,
    })
    .from(productVariantTable)
    .leftJoin(
      priceTable,
      and(
        eq(priceTable.variantId, productVariantTable.id),
        inArray(priceTable.priceListId, [...new Set(lists.values())]),
      ),
    )
    .where(
      inArray(
        productVariantTable.id,
        edits.map(({ id }) => id),
      ),
    );
  return priceEditProblems(
    [...new Set(saved.map(({ variantId }) => variantId))].map((id) => ({
      id,
      prices: Object.fromEntries(
        [...lists].flatMap(([storeId, priceListId]) => {
          const amount = saved.find(
            (row) => row.variantId === id && row.priceListId === priceListId,
          )?.amount;
          return typeof amount === "number" ? [[storeId, amount]] : [];
        }),
      ),
    })),
    edits,
  );
}

export async function missingStores(
  tx: Pick<Tx, "select">,
  variants: PricedVariants = {},
) {
  const ids = pricedStores(variants);
  if (!ids.length) {
    return [];
  }
  const stores = await tx
    .select({ id: storeTable.id, priceListId: storeTable.priceListId })
    .from(storeTable)
    .where(inArray(storeTable.id, ids));
  const lists = new Map(stores.map(({ id, priceListId }) => [id, priceListId]));
  const missing = ids.filter((id) => !lists.has(id));
  return [
    ...(missing.length ? [new StoreUnknown(missing)] : []),
    ...sharedPriceProblems(variants, lists),
  ];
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

export async function variantRanges(
  tx: Pick<Tx, "select" | "selectDistinct">,
  priceListIds: string[],
) {
  const ranked = tx
    .select({
      variantId: priceTable.variantId,
      rank: sql<number>`row_number() over (partition by ${priceTable.priceListId} order by ${priceTable.variantId})`.as(
        "rank",
      ),
    })
    .from(priceTable)
    .where(inArray(priceTable.priceListId, priceListIds))
    .as("ranked");
  const bounds = await tx
    .selectDistinct({ variantId: ranked.variantId })
    .from(ranked)
    .where(sql`${ranked.rank} % ${PRICE_BATCH} = 0`)
    .orderBy(asc(ranked.variantId));
  const edges = [undefined, ...bounds.map(({ variantId }) => variantId)];
  return edges.map((after, index) => ({ after, upTo: edges[index + 1] }));
}

export const inRange = (
  column: AnyPgColumn,
  { after, upTo }: { after?: string; upTo?: string },
) =>
  and(
    after ? gt(column, after) : undefined,
    upTo ? lte(column, upTo) : undefined,
  );

export async function lockPricedVariants(
  tx: Pick<Tx, "select" | "selectDistinct">,
  priceListIds: string[],
) {
  if (!priceListIds.length) {
    return;
  }
  for (const range of await variantRanges(tx, priceListIds)) {
    // biome-ignore lint/performance/noAwaitInLoops: each batch locks its variants by id in one statement, kept under the statement timeout
    await tx
      .select({ id: productVariantTable.id })
      .from(productVariantTable)
      .where(
        and(
          inRange(productVariantTable.id, range),
          exists(
            tx
              .select({ variantId: priceTable.variantId })
              .from(priceTable)
              .where(
                and(
                  eq(priceTable.variantId, productVariantTable.id),
                  inArray(priceTable.priceListId, priceListIds),
                  inRange(priceTable.variantId, range),
                ),
              ),
          ),
        ),
      )
      .orderBy(asc(productVariantTable.id))
      .for("key share");
  }
}

const pricedProducts = (
  tx: Pick<Tx, "select">,
  priceListIds: readonly string[],
) =>
  tx
    .select({ id: productVariantTable.productId })
    .from(productVariantTable)
    .innerJoin(
      priceTable,
      and(
        eq(priceTable.variantId, productVariantTable.id),
        inArray(priceTable.priceListId, [...priceListIds]),
      ),
    );

export async function lockPricedProducts(
  tx: Pick<Tx, "select">,
  priceListIds: readonly string[],
  also: readonly string[] = [],
) {
  if (!(priceListIds.length || also.length)) {
    return new Set<string>();
  }
  const listed = tx
    .select({ id: productTable.id })
    .from(productTable)
    .where(inArray(productTable.id, [...also]));
  const found = await tx
    .select({ id: productTable.id })
    .from(productTable)
    .where(
      inArray(
        productTable.id,
        priceListIds.length
          ? pricedProducts(tx, priceListIds).union(listed)
          : listed,
      ),
    )
    .orderBy(asc(productTable.id))
    .for(priceListIds.length ? "no key update" : "key share");
  return new Set(found.map(({ id }) => id));
}

export async function pricedProductIds(
  tx: Pick<Tx, "selectDistinct">,
  priceListId: string,
) {
  const rows = await tx
    .selectDistinct({ id: productVariantTable.productId })
    .from(productVariantTable)
    .innerJoin(priceTable, eq(priceTable.variantId, productVariantTable.id))
    .where(eq(priceTable.priceListId, priceListId))
    .orderBy(asc(productVariantTable.productId));
  return rows.map(({ id }) => id);
}

export async function bumpProducts(
  tx: Pick<Tx, "update">,
  productIds: string[],
) {
  await tx
    .update(productTable)
    .set({ version: sql`${productTable.version} + 1` })
    .where(inArray(productTable.id, productIds));
}

export async function publishedOnlyIn(
  tx: Pick<Tx, "select">,
  priceListId: string,
) {
  const other = alias(priceTable, "other");
  const sibling = alias(productVariantTable, "sibling");
  const pack = alias(productTable, "pack");
  const { componentProductId, collectionId, slotId } = bundleSlotOptionTable;
  const inSlot = eq(bundleSlotTable.id, slotId);
  const inPack = eq(pack.id, bundleSlotTable.bundleProductId);
  const alone = and(
    eq(productTable.status, "PUBLISHED"),
    inArray(productTable.id, pricedProducts(tx, [priceListId])),
    notInArray(
      productTable.id,
      tx
        .select({ id: sql<string>`${componentProductId}` })
        .from(bundleSlotOptionTable)
        .innerJoin(bundleSlotTable, inSlot)
        .innerJoin(pack, inPack)
        .where(and(isNotNull(componentProductId), ne(pack.status, "ARCHIVED"))),
    ),
    notInArray(
      productTable.id,
      tx
        .select({ id: collectionProductTable.productId })
        .from(collectionProductTable)
        .innerJoin(
          bundleSlotOptionTable,
          eq(collectionId, collectionProductTable.collectionId),
        )
        .innerJoin(bundleSlotTable, inSlot)
        .innerJoin(pack, inPack)
        .where(ne(pack.status, "ARCHIVED")),
    ),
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
