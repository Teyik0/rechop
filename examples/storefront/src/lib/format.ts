import type { Currency, Locale } from "./rechop";

export const formatPrice = (
  amount: number,
  currency: Currency,
  locale: Locale,
) =>
  new Intl.NumberFormat(locale, { style: "currency", currency }).format(
    amount / 100,
  );

export const formatRate = (hundredths: number, locale: Locale) =>
  new Intl.NumberFormat(locale, {
    style: "percent",
    maximumFractionDigits: 1,
  }).format(hundredths / 10_000);

export const formatDate = (iso: string, locale: Locale) =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: "long",
    timeZone: "Europe/Paris",
  }).format(new Date(iso));

export const formatMoment = (iso: string, locale: Locale, timeZone?: string) =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: "full",
    timeStyle: "short",
    ...(timeZone && { timeZone }),
  }).format(new Date(iso));

export const formatTime = (iso: string, locale: Locale, timeZone: string) =>
  new Intl.DateTimeFormat(locale, { timeStyle: "short", timeZone }).format(
    new Date(iso),
  );

export const formatDay = (iso: string, locale: Locale, timeZone: string) =>
  new Intl.DateTimeFormat(locale, {
    weekday: "long",
    day: "numeric",
    month: "long",
    timeZone,
  }).format(new Date(iso));

export const countryName = (country: string, locale: Locale) =>
  new Intl.DisplayNames([locale], { type: "region" }).of(country) ?? country;

export const languageName = (code: Locale) =>
  new Intl.DisplayNames([code], { type: "language" }).of(code) ?? code;
