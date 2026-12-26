import type { inventoryResult } from "@rechop/server/modules/inventories/model";
import { STOCK_UNITS } from "@rechop/server/modules/inventories/model";
import { SHOP_TIME_ZONE } from "@rechop/server/modules/orders/model";
import type { amounts } from "@rechop/server/modules/price-lists/model";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { SKIP_MAX } from "@rechop/server/modules/shared";

type Currency = amounts[number]["currency"];
const cached = (options: Intl.NumberFormatOptions) => {
  const formats = new Map<Currency, Intl.NumberFormat>();
  return (cents: number, currency: Currency) => {
    let format = formats.get(currency);
    if (!format) {
      format = new Intl.NumberFormat("fr-FR", {
        ...options,
        currency,
        currencyDisplay: "narrowSymbol",
        style: "currency",
      });
      formats.set(currency, format);
    }
    return format.format(cents / 100);
  };
};
export const formatPrice = cached({});
export const formatPriceShort = cached({
  maximumFractionDigits: 1,
  notation: "compact",
});
export const formatWholePrice = cached({ maximumFractionDigits: 0 });
export const currencySign = (currency: Currency) =>
  new Intl.NumberFormat("fr-FR", {
    currency,
    currencyDisplay: "narrowSymbol",
    style: "currency",
  })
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
const share = new Intl.NumberFormat("fr-FR", {
  style: "percent",
  maximumFractionDigits: 1,
});
export const formatRate = (taxRate: number) => share.format(taxRate / 10_000);
export const customerName = ({
  email,
  id,
  name,
}: {
  email: string | null;
  id: string | null;
  name: string | null;
}) => {
  const isGuest = id === null || (name === null && email !== null);
  return name || (isGuest ? "Guest" : email) || "Deleted account";
};

export const formatPercent = (ratio: number) => share.format(ratio);
const list = new Intl.ListFormat("en");
export const formatList = (items: string[]) => list.format(items);

const regions = new Intl.DisplayNames(["en"], { type: "region" });
const COUNTRY_CODE = /^[A-Z]{2}$/u;
export const countryName = (code: string) =>
  (COUNTRY_CODE.test(code) ? regions.of(code) : undefined) ?? code;

export const typedName = (text: string) =>
  text.toLowerCase().replaceAll("’", "'");

export const label = (value: string) =>
  value.charAt(0) + value.slice(1).toLowerCase();

const day = new Intl.DateTimeFormat("en-GB", {
  dateStyle: "medium",
  timeZone: SHOP_TIME_ZONE,
});
const time = new Intl.DateTimeFormat("en-GB", {
  timeStyle: "short",
  timeZone: SHOP_TIME_ZONE,
});
export const formatDateTime = (date: Date | string) =>
  `${day.format(new Date(date))}, ${time.format(new Date(date))}`;

const pickupDay = (timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    timeZone,
    weekday: "short",
  });
const pickupTime = (timeZone: string) =>
  new Intl.DateTimeFormat("en-GB", { timeStyle: "short", timeZone });
export const formatPickup = (at: Date | string, timeZone: string) =>
  `${pickupDay(timeZone).format(new Date(at))}, ${pickupTime(timeZone).format(new Date(at))}`;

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

const relative = new Intl.RelativeTimeFormat("en", {
  numeric: "auto",
  style: "short",
});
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
  return relative.format(Math.round(seconds / size), unit);
};

const mediumDate = new Intl.DateTimeFormat("en-US", {
  dateStyle: "medium",
  timeZone: "UTC",
});
export const formatDate = (value: Date | string) =>
  mediumDate.format(new Date(value));
const shortDate = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
  timeZone: "UTC",
});
export const formatDay = (value: Date | string) =>
  shortDate.format(new Date(value));

const shopDay = new Intl.DateTimeFormat("en-US", {
  day: "numeric",
  month: "short",
  timeZone: SHOP_TIME_ZONE,
});
export const formatShopDay = (value: Date | string) =>
  shopDay.format(new Date(value));

const count = new Intl.NumberFormat("en-US");
const percent = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
export const changeOf = (current: number, previous: number) => {
  if (!previous) {
    return {};
  }
  if (current === previous) {
    return { hint: "0 %" };
  }
  const change = `${percent.format((Math.abs(current - previous) / previous) * 100)} %`;
  return current < previous
    ? { hint: `−${change}`, tone: "destructive" as const }
    : { hint: `+${change}`, tone: "success" as const };
};
export type Counted = number | ProductModel.counted;
export const formatCount = (n: Counted) =>
  typeof n === "number"
    ? count.format(n)
    : `${count.format(n.count)}${n.more ? "+" : ""}`;

export const formatUsed = (used: number) =>
  formatCount({ count: used, more: used >= SKIP_MAX });

const amount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
type Dimension = keyof typeof STOCK_UNITS;

export const unitsOf = (dimension: Dimension) =>
  Object.entries(STOCK_UNITS[dimension]) as [string, number][];

export const formatStock = (quantity: number, dimension: Dimension) => {
  const units = unitsOf(dimension);
  const [unit, ratio] = units.findLast(([, r]) => quantity >= r) ??
    units[0] ?? ["", 1];
  return dimension === "COUNT" || quantity === 0
    ? count.format(quantity)
    : `${amount.format(quantity / ratio)} ${unit}`;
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
      note: `a variant needs ${formatStock(needed, dimension)}`,
    };
  }
  return {
    blocked,
    note: lowStockAt ? `alert at ${formatStock(lowStockAt, dimension)}` : "",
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
    return "Not tracked";
  }
  return `${count.format(stocks)} ${stocks === 1 ? "stock" : "stocks"}`;
};
