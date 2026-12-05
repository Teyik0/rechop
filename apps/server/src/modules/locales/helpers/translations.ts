import {
  LocaleNotFound,
  TranslationMissing,
  TranslationRequired,
} from "../errors";
import type { LockedLocales } from "./queries";

export function translationProblem(
  locales: LockedLocales,
  {
    created = [],
    edited = [],
  }: {
    created?: Record<string, unknown>[];
    edited?: Record<string, unknown>[];
  },
) {
  const unknown = [...created, ...edited]
    .flatMap(Object.keys)
    .find((code) => !locales.some((locale) => locale.code === code));
  if (unknown) {
    return new LocaleNotFound();
  }
  const enabled = locales.filter((locale) => locale.enabled);
  for (const translations of created) {
    const missing = enabled.find(({ code }) => !translations[code]);
    if (missing) {
      return new TranslationMissing(missing.code);
    }
  }
  for (const translations of edited) {
    const removed = enabled.find(({ code }) => translations[code] === null);
    if (removed) {
      return new TranslationRequired(removed.code);
    }
  }
}

export const textByLocale = <K extends string>(
  rows: ({ locale: string } & Record<K, string>)[],
  key: K,
) => Object.fromEntries(rows.map((row) => [row.locale, row[key]]));
