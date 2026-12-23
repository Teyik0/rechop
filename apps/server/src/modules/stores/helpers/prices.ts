import type { Tx } from "@rechop/server/lib/db";
import { and, asc, eq, ne, sql } from "drizzle-orm";

import {
  bundleOptionPriceTable,
  bundleSlotOptionTable,
  bundleSlotTable,
  priceListTable,
  priceTable,
  storeTable,
} from "../../../../drizzle/schema";
import { CatalogBusy, VersionConflict } from "../../errors";
import { PRODUCT_WRITE_BATCH } from "../../price-lists/constants";
import {
  bumpProducts,
  inRange,
  lockPricedVariants,
  pricedProductIds,
  publishedOnlyIn,
  variantRanges,
} from "../../price-lists/helpers/queries";
import type { currency } from "../../price-lists/model";
import { refreshListing } from "../../products/helpers/listing";
import type { References } from "../../shared";
import {
  StoreCurrencyMismatch,
  StoreNotFound,
  StorePricesSellPublished,
  StoreUnknown,
} from "../errors";
import type * as StoreModel from "../model";
import { lockAssorted } from "./assortment-writes";

export interface PricedStore {
  assortment: StoreModel.assortment;
  contactEmail: string | null;
  currency: currency;
  id: string;
  name: string;
  priceListId: string;
  stockPoolId: string;
  version: number;
}

type PricePlan = { keep: string } | { share: string } | { copyFrom?: string };

const sourceOf = (prices: StoreModel.storePrices | undefined) =>
  prices && ("shareWith" in prices ? prices.shareWith : prices.copyFrom);

export async function lockPricedStore(
  tx: Pick<Tx, "select">,
  storeId: string,
  prices: StoreModel.storePrices | undefined,
) {
  const sourceId = sourceOf(prices);
  const locked = new Map<string, PricedStore>();
  for (const id of [...new Set([storeId, sourceId ?? storeId])].toSorted()) {
    // biome-ignore lint/performance/noAwaitInLoops: stores are locked one at a time, by id, each in its own mode
    const [row] = await tx
      .select({
        id: storeTable.id,
        name: storeTable.name,
        contactEmail: storeTable.contactEmail,
        priceListId: storeTable.priceListId,
        currency: storeTable.currency,
        assortment: storeTable.assortment,
        stockPoolId: storeTable.stockPoolId,
        version: storeTable.version,
      })
      .from(storeTable)
      .where(eq(storeTable.id, id))
      .for(id === storeId ? "no key update" : "share");
    if (row) {
      locked.set(id, row);
    }
  }
  return {
    store: locked.get(storeId),
    source: sourceId ? locked.get(sourceId) : undefined,
  };
}

export async function lockEditedStore(
  tx: Pick<Tx, "select">,
  storeId: string,
  prices: StoreModel.storePrices | undefined,
  expectedVersion: number,
) {
  const { store, source } = await lockPricedStore(tx, storeId, prices);
  if (!store) {
    return new StoreNotFound();
  }
  return store.version === expectedVersion
    ? { store, source }
    : new VersionConflict("store", expectedVersion, store.version);
}

export function pricesProblems(
  sold: currency,
  current: PricedStore | undefined,
  prices: StoreModel.storePrices | undefined,
  source: PricedStore | undefined,
) {
  if (!prices) {
    return current?.currency === sold ? [] : [new StoreCurrencyMismatch()];
  }
  const sourceId = sourceOf(prices);
  if (sourceId && !source) {
    return [new StoreUnknown([sourceId])];
  }
  return source && source.currency !== sold
    ? [new StoreCurrencyMismatch()]
    : [];
}

async function copyPrices(tx: Tx, priceListId: string, copyFrom: string) {
  for (const range of await variantRanges(tx, [copyFrom])) {
    // biome-ignore lint/performance/noAwaitInLoops: each batch is one statement, kept under the statement timeout
    await tx.insert(priceTable).select(
      tx
        .select({
          priceListId: sql`${priceListId}::uuid`.as("priceListId"),
          variantId: priceTable.variantId,
          amount: priceTable.amount,
        })
        .from(priceTable)
        .where(
          and(
            eq(priceTable.priceListId, copyFrom),
            inRange(priceTable.variantId, range),
          ),
        )
        .orderBy(asc(priceTable.variantId)),
    );
  }
}

async function copySurcharges(tx: Tx, priceListId: string, copyFrom: string) {
  await tx.insert(bundleOptionPriceTable).select(
    tx
      .select({
        priceListId: sql`${priceListId}::uuid`.as("priceListId"),
        optionId: bundleOptionPriceTable.optionId,
        amount: bundleOptionPriceTable.amount,
      })
      .from(bundleOptionPriceTable)
      .innerJoin(
        bundleSlotOptionTable,
        eq(bundleSlotOptionTable.id, bundleOptionPriceTable.optionId),
      )
      .innerJoin(
        bundleSlotTable,
        eq(bundleSlotTable.id, bundleSlotOptionTable.slotId),
      )
      .innerJoin(
        priceTable,
        and(
          eq(priceTable.variantId, bundleSlotTable.bundleVariantId),
          eq(priceTable.priceListId, priceListId),
        ),
      )
      .where(eq(bundleOptionPriceTable.priceListId, copyFrom))
      .orderBy(asc(bundleOptionPriceTable.optionId)),
  );
}

class CopyRaced extends Error {}

export async function settleCopy<T>(write: Promise<T>) {
  try {
    return await write;
  } catch (error) {
    if (error instanceof CopyRaced) {
      return new CatalogBusy();
    }
    throw error;
  }
}

async function newPriceList(
  tx: Tx,
  storeCurrency: currency,
  copyFrom: string | undefined,
  locked: ReadonlySet<string>,
) {
  const id = Bun.randomUUIDv7();
  await tx.insert(priceListTable).values({ id, currency: storeCurrency });
  if (copyFrom) {
    await copyPrices(tx, id, copyFrom);
    await copySurcharges(tx, id, copyFrom);
    const ids = await pricedProductIds(tx, id);
    if (ids.some((productId) => !locked.has(productId))) {
      throw new CopyRaced();
    }
    for (let start = 0; start < ids.length; start += PRODUCT_WRITE_BATCH) {
      const batch = ids.slice(start, start + PRODUCT_WRITE_BATCH);
      // biome-ignore lint/performance/noAwaitInLoops: each batch refreshes and bumps its products in statements kept under the statement timeout
      await refreshListing(tx, batch, { restocked: false });
      await bumpProducts(tx, batch);
    }
  }
  return id;
}

async function bumpReleased(tx: Tx, priceListId: string) {
  const ids = await pricedProductIds(tx, priceListId);
  for (let start = 0; start < ids.length; start += PRODUCT_WRITE_BATCH) {
    // biome-ignore lint/performance/noAwaitInLoops: each batch bumps its products in one statement kept under the statement timeout
    await bumpProducts(tx, ids.slice(start, start + PRODUCT_WRITE_BATCH));
  }
}

const sharedBy = async (tx: Tx, store: PricedStore) =>
  await tx.$count(
    storeTable,
    and(
      eq(storeTable.priceListId, store.priceListId),
      ne(storeTable.id, store.id),
    ),
  );

async function planPrices(
  tx: Tx,
  current: PricedStore | undefined,
  prices: StoreModel.storePrices | undefined,
  source: PricedStore | undefined,
): Promise<PricePlan> {
  if (current && !prices) {
    return { keep: current.priceListId };
  }
  if (source && prices && "shareWith" in prices) {
    return source.priceListId === current?.priceListId
      ? { keep: source.priceListId }
      : { share: source.priceListId };
  }
  const own =
    current !== undefined &&
    source?.id === current.id &&
    (await sharedBy(tx, current)) === 0;
  return own
    ? { keep: current.priceListId }
    : { copyFrom: source?.priceListId };
}

async function lockLists(
  tx: Tx,
  locks: { id: string; mode: "key share" | "no key update" | "update" }[],
) {
  for (const { id, mode } of locks.toSorted((a, b) =>
    a.id.localeCompare(b.id),
  )) {
    // biome-ignore lint/performance/noAwaitInLoops: lists are locked one at a time, by id, each in its own mode
    await tx
      .select({ id: priceListTable.id })
      .from(priceListTable)
      .where(eq(priceListTable.id, id))
      .for(mode);
  }
}

export async function dropPriceList(tx: Tx, priceListId: string) {
  await tx.delete(priceListTable).where(eq(priceListTable.id, priceListId));
}

export async function lockPrices(
  tx: Tx,
  current: PricedStore | undefined,
  prices: StoreModel.storePrices | undefined,
  source: PricedStore | undefined,
) {
  const read = source?.priceListId;
  await lockLists(tx, [
    ...(read && read !== current?.priceListId
      ? [{ id: read, mode: "key share" as const }]
      : []),
    ...(current && prices
      ? [{ id: current.priceListId, mode: "no key update" as const }]
      : []),
  ]);
  const plan = await planPrices(tx, current, prices, source);
  const released =
    !("keep" in plan) && current && (await sharedBy(tx, current)) === 0
      ? current.priceListId
      : undefined;
  if (released) {
    await lockLists(tx, [{ id: released, mode: "update" }]);
  }
  const [target] = Object.entries(plan).flatMap(([how, id]) =>
    how === "copyFrom" ? [] : [id],
  );
  return { plan, released, target };
}

export async function placePrices(
  tx: Tx,
  storeCurrency: currency,
  {
    plan,
    released,
  }: Pick<Awaited<ReturnType<typeof lockPrices>>, "plan" | "released">,
  products: References = {},
) {
  if ("keep" in plan) {
    const kept = await lockAssorted(tx, products);
    return kept instanceof Error
      ? kept
      : { priceListId: plan.keep, repriced: false, unpriced: false };
  }
  const touched = [
    ...("copyFrom" in plan && plan.copyFrom ? [plan.copyFrom] : []),
    ...(released ? [released] : []),
  ];
  await lockPricedVariants(tx, touched);
  const locked = await lockAssorted(tx, products, touched);
  if (locked instanceof Error) {
    return locked;
  }
  if (released) {
    const alone = await publishedOnlyIn(tx, released);
    if (alone.count) {
      return new StorePricesSellPublished(alone.count, alone.ids);
    }
    await bumpReleased(tx, released);
  }
  const priceListId =
    "share" in plan
      ? plan.share
      : await newPriceList(tx, storeCurrency, plan.copyFrom, locked);
  return {
    priceListId,
    repriced: true,
    unpriced: "copyFrom" in plan && !plan.copyFrom,
  };
}
