import { SKIP_MAX } from "@rechop/server/modules/constants";
import type { inventoryResult } from "@rechop/server/modules/inventories/model";
import { STOCK_UNITS } from "@rechop/server/modules/inventories/model";
import { SHOP_TIME_ZONE } from "@rechop/server/modules/orders/model";
import type { amounts } from "@rechop/server/modules/price-lists/model";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { COUNTRIES } from "@rechop/server/modules/stores/constants";

import { m } from "../paraglide/messages";
import type { Locale } from "../paraglide/runtime";
import { getLocale } from "../paraglide/runtime";

const TAGS = { en: "en-US", fr: "fr-FR" } satisfies Record<Locale, string>;

const once = <Key, Value>(create: (key: Key) => Value) => {
  const made = new Map<Key, Value>();
  return (key: Key) => {
    const value = made.get(key) ?? create(key);
    made.set(key, value);
    return value;
  };
};
const perLocale = <Value>(create: (tag: string) => Value) => {
  const of = once((locale: Locale) => create(TAGS[locale]));
  return () => of(getLocale());
};

type Currency = amounts[number]["currency"];
const money = (options: Intl.NumberFormatOptions) =>
  perLocale((tag) =>
    once(
      (currency: Currency) =>
        new Intl.NumberFormat(tag, {
          ...options,
          currency,
          currencyDisplay: "narrowSymbol",
          style: "currency",
        }),
    ),
  );
const priceIn = (options: Intl.NumberFormatOptions) => {
  const formats = money(options);
  return (cents: number, currency: Currency) =>
    formats()(currency).format(cents / 100);
};
export const formatPrice = priceIn({});
export const formatPriceShort = priceIn({
  maximumFractionDigits: 1,
  notation: "compact",
});
export const formatWholePrice = priceIn({ maximumFractionDigits: 0 });
const signs = money({});
export const currencySign = (currency: Currency) =>
  signs()(currency)
    .formatToParts(0)
    .find(({ type }) => type === "currency")?.value ?? currency;
export const formatAmounts = (totals: amounts) =>
  totals
    .map((total) => formatPrice(total.amount, total.currency))
    .join(" · ") || "—";
export const formatAverages = (
  totals: (amounts[number] & { orders: number })[],
) =>
  formatAmounts(
    totals.flatMap(({ orders, ...total }) =>
      orders ? [{ ...total, amount: Math.round(total.amount / orders) }] : [],
    ),
  );
const share = perLocale(
  (tag) =>
    new Intl.NumberFormat(tag, { maximumFractionDigits: 1, style: "percent" }),
);
export const formatRate = (taxRate: number) => share().format(taxRate / 10_000);
export const customerName = ({
  account,
  email,
  id,
  name,
}: {
  account?: object | null;
  email: string | null;
  id: string | null;
  name: string | null;
}) => {
  const isGuest = id === null || (name === null && email !== null && !account);
  return (
    name || (isGuest ? m.common_guest() : email) || m.common_deleted_account()
  );
};

const plainAmount = perLocale(
  (tag) => new Intl.NumberFormat(tag, { minimumFractionDigits: 2 }),
);
export const formatAmount = (cents: number) =>
  plainAmount().format(cents / 100);

export const formatPercent = (ratio: number) => share().format(ratio);
const alternatives = perLocale(
  (tag) => new Intl.ListFormat(tag, { type: "disjunction" }),
);
export const formatAlternatives = (items: string[]) =>
  alternatives().format(items);
const wholeShare = perLocale(
  (tag) => new Intl.NumberFormat(tag, { style: "percent" }),
);
export const formatWholePercent = (ratio: number) => wholeShare().format(ratio);
const list = perLocale((tag) => new Intl.ListFormat(tag));
export const formatList = (items: string[]) => list().format(items);

const regions = perLocale(
  (tag) => new Intl.DisplayNames([tag], { type: "region" }),
);
const COUNTRY_CODE = /^[A-Z]{2}$/u;
export const countryName = (code: string) =>
  (COUNTRY_CODE.test(code) ? regions().of(code) : undefined) ?? code;
export const countriesByName = perLocale((tag) =>
  COUNTRIES.toSorted((a, b) =>
    countryName(a).localeCompare(countryName(b), tag),
  ),
);

const languages = perLocale(
  (tag) => new Intl.DisplayNames([tag], { type: "language" }),
);
export const languageName = (code: string) => languages().of(code) ?? code;

export const typedName = (text: string) =>
  text.toLowerCase().replaceAll("’", "'");

export const label = (value: string) =>
  value.charAt(0) + value.slice(1).toLowerCase();

const dateIn = (options: Intl.DateTimeFormatOptions) => {
  const formats = perLocale((tag) =>
    once(
      (timeZone: string) =>
        new Intl.DateTimeFormat(tag, { ...options, timeZone }),
    ),
  );
  return (date: Date | string, timeZone: string) =>
    formats()(timeZone).format(new Date(date));
};
const mediumDate = dateIn({ dateStyle: "medium" });
const longDay = dateIn({ day: "numeric", month: "long", weekday: "long" });
const shortDate = dateIn({ day: "numeric", month: "short" });
const weekday = dateIn({ day: "numeric", month: "short", weekday: "short" });
const time = dateIn({ hourCycle: "h23", timeStyle: "short" });

const longWeekday = dateIn({ weekday: "long" });
export const weekdayName = (fromMonday: number) =>
  longWeekday(new Date(Date.UTC(2024, 0, 1 + fromMonday)), "UTC");

export const formatDateTime = (date: Date | string) =>
  `${mediumDate(date, SHOP_TIME_ZONE)}, ${time(date, SHOP_TIME_ZONE)}`;
export const formatPickup = (at: Date | string, timeZone: string) =>
  `${weekday(at, timeZone)}, ${time(at, timeZone)}`;
export const formatDate = (date: Date | string) => mediumDate(date, "UTC");
export const formatDay = (date: Date | string) => shortDate(date, "UTC");
export const formatToday = (date: Date) => longDay(date, SHOP_TIME_ZONE);
export const formatShopDay = (date: Date | string) =>
  shortDate(date, SHOP_TIME_ZONE);

const shopInput = new Intl.DateTimeFormat("sv-SE", {
  dateStyle: "short",
  timeStyle: "short",
  timeZone: SHOP_TIME_ZONE,
});
export const toShopInput = (date: Date | string) =>
  shopInput.format(new Date(date)).replace(" ", "T");
const offsetAt = (utc: number) =>
  new Date(`${toShopInput(new Date(utc))}Z`).getTime() - utc;
export const fromShopInput = (local: string) => {
  const wall = new Date(`${local}Z`).getTime();
  return new Date(wall - offsetAt(wall - offsetAt(wall)));
};

const relative = perLocale(
  (tag) =>
    new Intl.RelativeTimeFormat(tag, {
      numeric: "auto",
      style: tag === TAGS.fr ? "long" : "short",
    }),
);
const UNITS = [
  ["year", 31_536_000],
  ["month", 2_592_000],
  ["day", 86_400],
  ["hour", 3600],
] as const;

export const formatAgo = (date: Date | string) => {
  const seconds = (new Date(date).getTime() - Date.now()) / 1000;
  const [unit, size] = UNITS.find(([, s]) => Math.abs(seconds) >= s) ?? [
    "minute",
    60,
  ];
  const elapsed = Math.round(seconds / size);
  return elapsed
    ? relative().format(elapsed, unit)
    : relative().format(0, "second");
};

const count = perLocale((tag) => new Intl.NumberFormat(tag));
const change = perLocale(
  (tag) =>
    new Intl.NumberFormat(tag, {
      maximumFractionDigits: 0,
      signDisplay: "exceptZero",
      style: "percent",
    }),
);
export const changeOf = (current: number, previous: number) => {
  if (!previous) {
    return {};
  }
  const hint = change().format((current - previous) / previous);
  if (current === previous) {
    return { hint };
  }
  return {
    hint,
    tone: current < previous ? ("destructive" as const) : ("success" as const),
  };
};
export type Counted = number | ProductModel.counted;
export const formatCount = (n: Counted) =>
  typeof n === "number"
    ? count().format(n)
    : `${count().format(n.count)}${n.more ? "+" : ""}`;

export const plural = (n: Counted) => ({
  count: typeof n === "number" ? n : n.count,
  shown: formatCount(n),
});

export const formatUsed = (used: number) =>
  formatCount({ count: used, more: used >= SKIP_MAX });

const amount = perLocale(
  (tag) => new Intl.NumberFormat(tag, { maximumFractionDigits: 3 }),
);
const sizes = perLocale((tag) =>
  once(
    (unit: "kilobyte" | "megabyte") =>
      new Intl.NumberFormat(tag, {
        maximumFractionDigits: unit === "megabyte" ? 1 : 0,
        style: "unit",
        unit,
      }),
  ),
);
export const formatBytes = (bytes: number) =>
  bytes < 1_000_000
    ? sizes()("kilobyte").format(Math.max(1, bytes / 1000))
    : sizes()("megabyte").format(bytes / 1_000_000);

type Dimension = keyof typeof STOCK_UNITS;

export const unitsOf = (dimension: Dimension) =>
  Object.entries(STOCK_UNITS[dimension]) as [string, number][];

export const formatStock = (quantity: number, dimension: Dimension) => {
  const units = unitsOf(dimension);
  const [unit, ratio] = units.findLast(([, r]) => quantity >= r) ??
    units[0] ?? ["", 1];
  return dimension === "COUNT" || quantity === 0
    ? count().format(quantity)
    : `${amount().format(quantity / ratio)} ${unit}`;
};

export const stockAlert = ({
  dimension,
  lowStockAt,
  maxPerUnit,
  quantity,
}: Pick<
  inventoryResult,
  "dimension" | "lowStockAt" | "maxPerUnit" | "quantity"
>) => {
  const needed = maxPerUnit ?? 0;
  const blocked = quantity > 0 && quantity < needed;
  if (blocked) {
    return {
      blocked,
      note: m.common_stock_needed({ quantity: formatStock(needed, dimension) }),
    };
  }
  return {
    blocked,
    note: lowStockAt
      ? m.common_stock_alert({ quantity: formatStock(lowStockAt, dimension) })
      : "",
  };
};

export const formatTotalStock = (
  total: number | null,
  dimension: Dimension | null | undefined,
  stocks: number,
) => {
  if (total !== null && dimension) {
    return formatStock(total, dimension);
  }
  if (!stocks) {
    return m.common_not_tracked();
  }
  return m.common_stocks(plural(stocks));
};
