import type { hostResult } from "@rechop/server/modules/stores/model";
import { getLocale } from "@teyik0/furin";

import { m } from "../paraglide/messages";

const perLocale = <T>(create: (locale: string) => T) => {
  const made = new Map<string, T>();
  return () => {
    const locale = getLocale();
    let formatter = made.get(locale);
    if (!formatter) {
      formatter = create(locale);
      made.set(locale, formatter);
    }
    return formatter;
  };
};

const money = perLocale(
  () => new Map<hostResult["currency"], Intl.NumberFormat>(),
);

export const formatPrice = (
  cents: number,
  currency: hostResult["currency"],
) => {
  const formats = money();
  let format = formats.get(currency);
  if (!format) {
    format = new Intl.NumberFormat(getLocale(), {
      currency,
      style: "currency",
    });
    formats.set(currency, format);
  }
  return format.format(cents / 100);
};

const percent = perLocale(
  (locale) =>
    new Intl.NumberFormat(locale, {
      maximumFractionDigits: 1,
      style: "percent",
    }),
);

export const formatRate = (taxRate: number) =>
  percent().format(taxRate / 10_000);

const day = perLocale(
  (locale) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: "long",
      timeZone: "Europe/Paris",
    }),
);

export const formatDate = (date: Date) => day().format(new Date(date));

const moment = perLocale(
  (locale) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: "long",
      timeStyle: "medium",
      timeZone: "Europe/Paris",
    }),
);

export const formatMoment = (date: Date) => moment().format(new Date(date));

const month = perLocale(
  (locale) =>
    new Intl.DateTimeFormat(locale, {
      month: "long",
      year: "numeric",
      timeZone: "Europe/Paris",
    }),
);

export const formatMonth = (date: Date) => month().format(new Date(date));

const round = perLocale(
  () => new Map<hostResult["currency"], Intl.NumberFormat>(),
);

export const formatRoundPrice = (
  cents: number,
  currency: hostResult["currency"],
) => {
  const formats = round();
  let format = formats.get(currency);
  if (!format) {
    format = new Intl.NumberFormat(getLocale(), {
      currency,
      style: "currency",
      trailingZeroDisplay: "stripIfInteger",
    });
    formats.set(currency, format);
  }
  return format.format(cents / 100);
};

const regions = perLocale(
  (locale) => new Intl.DisplayNames([locale], { type: "region" }),
);

const metres = perLocale(
  (locale) =>
    new Intl.NumberFormat(locale, {
      maximumFractionDigits: 0,
      style: "unit",
      unit: "meter",
    }),
);
const kilometres = perLocale(
  (locale) =>
    new Intl.NumberFormat(locale, {
      maximumFractionDigits: 1,
      style: "unit",
      unit: "kilometer",
    }),
);

export const formatDistance = (distance: number) =>
  distance < 1000
    ? metres().format(Math.round(distance / 10) * 10)
    : kilometres().format(distance / 1000);

export const countryName = (code: string) => regions().of(code) ?? code;

const weekday = perLocale(
  (locale) =>
    new Intl.DateTimeFormat(locale, { timeZone: "UTC", weekday: "long" }),
);
const MONDAY = Date.UTC(2024, 0, 1);
const DAY_MS = 86_400_000;

export const formatWeekday = (index: number) =>
  weekday().format(new Date(MONDAY + index * DAY_MS));

const calendarDay = perLocale(
  (locale) =>
    new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "long",
      timeZone: "UTC",
    }),
);

export const formatDay = (date: string) => calendarDay().format(new Date(date));

const formatterAt = (options: Intl.DateTimeFormatOptions) => {
  const zones = perLocale(() => new Map<string, Intl.DateTimeFormat>());
  return (at: Date | string, timeZone: string) => {
    const made = zones();
    let formatter = made.get(timeZone);
    if (!formatter) {
      formatter = new Intl.DateTimeFormat(getLocale(), {
        ...options,
        timeZone,
      });
      made.set(timeZone, formatter);
    }
    return formatter.format(new Date(at));
  };
};

const PICKUP_DAY = { day: "numeric", month: "long", weekday: "long" } as const;
const PICKUP_TIME = {
  hour: "2-digit",
  hourCycle: "h23",
  minute: "2-digit",
} as const;
export const formatPickupDay = formatterAt(PICKUP_DAY);
export const formatPickupTime = formatterAt(PICKUP_TIME);
export const formatPickup = (at: Date | string, timeZone: string) =>
  m.common_pickup_at({
    day: formatPickupDay(at, timeZone),
    time: formatPickupTime(at, timeZone),
  });

const DELAYS = [
  { minutes: 1440, unit: "day", unitDisplay: "long" },
  { minutes: 60, unit: "hour", unitDisplay: "short" },
  { minutes: 1, unit: "minute", unitDisplay: "short" },
] as const;

export const formatDelay = (delay: number) => {
  const { minutes, ...unit } =
    DELAYS.find((one) => delay % one.minutes === 0) ?? DELAYS[2];
  return new Intl.NumberFormat(getLocale(), { ...unit, style: "unit" }).format(
    delay / minutes,
  );
};

const fullDay = perLocale(
  (locale) =>
    new Intl.DateTimeFormat(locale, {
      day: "numeric",
      month: "long",
      timeZone: "UTC",
      weekday: "long",
    }),
);

export const formatFullDay = (date: string) => fullDay().format(new Date(date));
