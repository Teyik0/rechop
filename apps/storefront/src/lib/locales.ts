import { notFound } from "@teyik0/furin";

import type { Locale } from "../paraglide/runtime";
import { baseLocale, isLocale } from "../paraglide/runtime";

type Ordered<Left, All = Left> = [Left] extends [never]
  ? []
  : Left extends Left
    ? [Left, ...Ordered<Exclude<All, Left>>]
    : never;

export type EveryLocale = Ordered<Locale>;

export const shopLocales = (
  languages: { code: string; isDefault: boolean }[],
) => {
  const locales = languages.map(({ code }) => code).filter(isLocale);
  const [first] = locales;
  if (first === undefined) {
    notFound();
  }
  const preferred = languages.find(({ isDefault }) => isDefault)?.code;
  const defaultLocale =
    locales.find((code) => code === preferred) ??
    locales.find((code) => code === baseLocale) ??
    first;
  return { defaultLocale, locales };
};
