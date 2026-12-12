import { STOCK_UNITS } from "@rechop/server/modules/inventories/model";
import { SHOP_TIME_ZONE } from "@rechop/server/modules/orders/model";

const money = new Map<string, Intl.NumberFormat>();
export const formatPrice = (cents: number, currency = "EUR") => {
  let format = money.get(currency);
  if (!format) {
    format = new Intl.NumberFormat("fr-FR", { currency, style: "currency" });
    money.set(currency, format);
  }
  return format.format(cents / 100);
};
const eurShort = new Intl.NumberFormat("fr-FR", {
  currency: "EUR",
  maximumFractionDigits: 1,
  notation: "compact",
  style: "currency",
});
export const formatPriceShort = (cents: number) => eurShort.format(cents / 100);
const share = new Intl.NumberFormat("fr-FR", {
  style: "percent",
  maximumFractionDigits: 1,
});
export const formatPercent = (ratio: number) => share.format(ratio);
const list = new Intl.ListFormat("en");
export const formatList = (items: string[]) => list.format(items);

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
export const formatCount = (n: number) => count.format(n);

const amount = new Intl.NumberFormat("en-US", { maximumFractionDigits: 3 });
type Dimension = keyof typeof STOCK_UNITS;

export const unitsOf = (dimension: Dimension) =>
  Object.entries(STOCK_UNITS[dimension]) as [string, number][];

export const formatStock = (quantity: number, dimension: Dimension) => {
  const units = unitsOf(dimension);
  const [unit, ratio] = units.findLast(([, r]) => quantity >= r) ??
    units[0] ?? ["", 1];
  return dimension === "COUNT"
    ? count.format(quantity)
    : `${amount.format(quantity / ratio)} ${unit}`;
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
