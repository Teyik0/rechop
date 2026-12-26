import type { Tx } from "@rechop/server/lib/db";
import type { SQL } from "drizzle-orm";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import { shippingRateTable } from "../../../../drizzle/schema";
import { relayPrice } from "../../carriers/helpers/keys";
import { lastShippedTo } from "../../customers/helpers/sheet";
import { storePricing } from "../../price-lists/helpers/queries";
import type { currency } from "../../price-lists/model";
import {
  ShippingCurrencyMismatch,
  ShippingRateExists,
  ShippingRateUnknown,
} from "../errors";
import type * as StoreModel from "../model";

export interface Destination {
  country?: StoreModel.country;
  customerId?: string;
  delivery?: "HOME" | "RELAY";
  near?: string | null;
  pickupLocationId?: string;
}

const rateColumns = {
  country: shippingRateTable.country,
  amount: shippingRateTable.amount,
  maxDays: shippingRateTable.maxDays,
};

export async function readRates(tx: Pick<Tx, "select">, storeIds: string[]) {
  const rates = await tx
    .select({
      storeId: shippingRateTable.storeId,
      relayAmount: shippingRateTable.relayAmount,
      ...rateColumns,
    })
    .from(shippingRateTable)
    .where(inArray(shippingRateTable.storeId, storeIds))
    .orderBy(asc(shippingRateTable.country));
  return Map.groupBy(rates, ({ storeId }) => storeId);
}

export const ratesOf = (
  rates: Awaited<ReturnType<typeof readRates>>,
  storeId: string,
): StoreModel.shippingRate[] =>
  (rates.get(storeId) ?? []).map(({ storeId: _, ...rate }) => rate);

async function rateTo(
  tx: Pick<Tx, "select">,
  storeId: string,
  { country, near, customerId }: Destination,
) {
  const first = (guess: SQL) =>
    desc(sql`coalesce(${shippingRateTable.country} = ${guess}, false)`);
  const lastCountry =
    customerId &&
    sql`(${lastShippedTo(tx, { storeId, customerId })}) ->> 'country'`;
  const [rate] = await tx
    .select(rateColumns)
    .from(shippingRateTable)
    .where(
      and(
        eq(shippingRateTable.storeId, storeId),
        country ? eq(shippingRateTable.country, country) : undefined,
      ),
    )
    .orderBy(
      ...(lastCountry && !country ? [first(lastCountry)] : []),
      ...(near && !country ? [first(sql`${near}`)] : []),
      asc(shippingRateTable.amount),
      asc(shippingRateTable.country),
    )
    .limit(1);
  return rate ?? null;
}

export async function shippedPricing(
  tx: Pick<Tx, "select">,
  storeId: string,
  destination: Destination,
  locked = false,
) {
  const store = await storePricing(tx, storeId, locked);
  return store instanceof Error
    ? store
    : {
        ...store,
        country: destination.country,
        delivery: destination.delivery,
        pickupLocationId: destination.pickupLocationId,
        rate: await rateTo(tx, storeId, destination),
        relayAmount: await relayPrice(tx, storeId),
      };
}

export function planRates(
  current: StoreModel.shippingRate[],
  { create = [], update = [], delete: removed = [] }: StoreModel.shippingEdits,
  revalued: boolean,
) {
  const held = new Map(current.map((rate) => [rate.country, rate]));
  const taken = create.flatMap(({ country }) =>
    held.has(country) ? [country] : [],
  );
  const unknown = [...update.map(({ country }) => country), ...removed].filter(
    (country) => !held.has(country),
  );
  const edited = new Set([...update.map(({ country }) => country), ...removed]);
  const unpriced = update.flatMap(({ country, relayAmount }) =>
    relayAmount === undefined &&
    typeof held.get(country)?.relayAmount === "number"
      ? [country]
      : [],
  );
  const kept = revalued
    ? [
        ...[...held.keys()].filter((country) => !edited.has(country)),
        ...unpriced,
      ]
    : [];
  const written = [...create, ...update].flatMap(({ relayAmount, ...sent }) => {
    const before = held.get(sent.country);
    const rate = {
      ...sent,
      relayAmount:
        relayAmount === undefined ? (before?.relayAmount ?? null) : relayAmount,
    };
    return !revalued &&
      before?.amount === rate.amount &&
      before.maxDays === rate.maxDays &&
      before.relayAmount === rate.relayAmount
      ? []
      : [rate];
  });
  return {
    problems: [
      ...(unknown.length ? [new ShippingRateUnknown(unknown)] : []),
      ...(taken.length ? [new ShippingRateExists(taken)] : []),
      ...(kept.length ? [new ShippingCurrencyMismatch(kept)] : []),
    ],
    replaced: [
      ...removed,
      ...written.flatMap(({ country }) => (held.has(country) ? [country] : [])),
    ],
    written,
  };
}

export async function dropRates(
  tx: Pick<Tx, "delete">,
  storeId: string,
  countries: StoreModel.country[],
) {
  if (countries.length) {
    await tx
      .delete(shippingRateTable)
      .where(
        and(
          eq(shippingRateTable.storeId, storeId),
          inArray(shippingRateTable.country, countries),
        ),
      );
  }
}

export async function addRates(
  tx: Pick<Tx, "insert">,
  storeId: string,
  sold: currency,
  rates: StoreModel.newRate[],
) {
  if (rates.length) {
    await tx
      .insert(shippingRateTable)
      .values(rates.map((rate) => ({ storeId, currency: sold, ...rate })));
  }
}
