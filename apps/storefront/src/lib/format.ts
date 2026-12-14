import { FREE_SHIPPING_ABOVE } from "@rechop/server/modules/orders/constants";
import { getLocale } from "@teyik0/furin";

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

const money = perLocale(() => new Map<string, Intl.NumberFormat>());

export const formatPrice = (cents: number, currency = "EUR") => {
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

const day = perLocale(
  (locale) =>
    new Intl.DateTimeFormat(locale, {
      dateStyle: "long",
      timeZone: "Europe/Paris",
    }),
);

export const formatDate = (date: Date) => day().format(new Date(date));

const month = perLocale(
  (locale) =>
    new Intl.DateTimeFormat(locale, {
      month: "long",
      year: "numeric",
      timeZone: "Europe/Paris",
    }),
);

export const formatMonth = (date: Date) => month().format(new Date(date));

const roundEur = perLocale(
  (locale) =>
    new Intl.NumberFormat(locale, {
      currency: "EUR",
      style: "currency",
      trailingZeroDisplay: "stripIfInteger",
    }),
);

export const freeShippingAbove = () =>
  roundEur().format(FREE_SHIPPING_ABOVE / 100);
