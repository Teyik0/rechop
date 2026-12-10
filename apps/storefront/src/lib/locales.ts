import type { languageCode } from "@spice-world/server/modules/locales/model";

import { baseLocale, isLocale } from "../paraglide/runtime";

export const shopLocales = (
  languages: { code: languageCode; isDefault: boolean }[],
) => {
  const locales = languages.map(({ code }) => code).filter(isLocale);
  const [first] = locales;
  if (first === undefined) {
    throw new Error("No live language has interface messages.");
  }
  const preferred = languages.find(({ isDefault }) => isDefault)?.code;
  const defaultLocale =
    locales.find((code) => code === preferred) ??
    locales.find((code) => code === baseLocale) ??
    first;
  return { defaultLocale, locales };
};
