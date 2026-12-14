import type { Tx } from "@rechop/server/lib/db";
import { and, asc, eq, ne, sql } from "drizzle-orm";

import {
  priceListTable,
  priceTable,
  storeTable,
} from "../../../../drizzle/schema";
import {
  lockPricedVariants,
  lockPriceLists,
} from "../../price-lists/helpers/queries";
import type { currency } from "../../price-lists/model";
import { StoreCurrencyMismatch, StoreUnknown } from "../errors";
import type * as StoreModel from "../model";

interface PricedStore {
  currency: currency;
  id: string;
  priceListId?: string;
}

export type PricePlan =
  { keep: string } | { share: string } | { copyFrom?: string };

async function newPriceList(
  tx: Tx,
  storeCurrency: currency,
  { copyFrom }: { copyFrom?: string },
) {
  const id = Bun.randomUUIDv7();
  await tx.insert(priceListTable).values({ id, currency: storeCurrency });
  if (copyFrom) {
    await tx.insert(priceTable).select(
      tx
        .select({
          priceListId: sql`${id}::uuid`.as("priceListId"),
          variantId: priceTable.variantId,
          amount: priceTable.amount,
        })
        .from(priceTable)
        .where(eq(priceTable.priceListId, copyFrom))
        .orderBy(asc(priceTable.variantId)),
    );
  }
  return id;
}

const sharedBy = async (tx: Tx, store: PricedStore) =>
  store.priceListId
    ? await tx.$count(
        storeTable,
        and(
          eq(storeTable.priceListId, store.priceListId),
          ne(storeTable.id, store.id),
        ),
      )
    : 0;

async function planPrices(
  tx: Tx,
  store: PricedStore,
  prices: StoreModel.storePrices = {},
): Promise<PricePlan | StoreUnknown | StoreCurrencyMismatch> {
  const sourceId = "shareWith" in prices ? prices.shareWith : prices.copyFrom;
  const [source] = sourceId
    ? await tx
        .select({
          priceListId: storeTable.priceListId,
          currency: storeTable.currency,
        })
        .from(storeTable)
        .where(eq(storeTable.id, sourceId))
        .for("share")
    : [];
  if (sourceId && !source) {
    return new StoreUnknown([sourceId]);
  }
  if (source && source.currency !== store.currency) {
    return new StoreCurrencyMismatch();
  }
  if (source) {
    await lockPriceLists(tx, [source.priceListId]);
  }
  if (source && "shareWith" in prices) {
    return source.priceListId === store.priceListId
      ? { keep: source.priceListId }
      : { share: source.priceListId };
  }
  const own =
    sourceId === store.id &&
    store.priceListId !== undefined &&
    (await sharedBy(tx, store)) === 0;
  return own
    ? { keep: store.priceListId as string }
    : { copyFrom: source?.priceListId };
}

async function releasePriceList(tx: Tx, store: Required<PricedStore>) {
  if ((await sharedBy(tx, store)) > 0) {
    return false;
  }
  await tx
    .select({ id: priceListTable.id })
    .from(priceListTable)
    .where(eq(priceListTable.id, store.priceListId))
    .for("update");
  await lockPricedVariants(tx, store.priceListId);
  return true;
}

export async function dropPriceList(tx: Tx, priceListId: string) {
  await tx.delete(priceListTable).where(eq(priceListTable.id, priceListId));
}

export async function placePrices(
  tx: Tx,
  store: { currency: currency; id: string },
  current: { currency: currency; priceListId: string } | undefined,
  prices: StoreModel.storePrices | undefined,
) {
  if (!prices) {
    return current?.currency === store.currency
      ? { priceListId: current.priceListId, repriced: false }
      : new StoreCurrencyMismatch();
  }
  const plan = await planPrices(
    tx,
    { ...store, priceListId: current?.priceListId },
    prices,
  );
  if (plan instanceof Error) {
    return plan;
  }
  if ("keep" in plan) {
    return { priceListId: plan.keep, repriced: false };
  }
  const released =
    current && (await releasePriceList(tx, { id: store.id, ...current }))
      ? current.priceListId
      : undefined;
  const priceListId =
    "share" in plan ? plan.share : await newPriceList(tx, store.currency, plan);
  return { priceListId, repriced: true, released };
}
