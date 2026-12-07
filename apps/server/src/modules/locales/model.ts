import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import type { TSchema } from "typebox";

export const LOCALE_CODE = /^[a-z]{2}$/u;

export const localeCode = t.String({
  pattern: LOCALE_CODE.source,
  error: "Use a two-letter language code in lowercase.",
});

export const localeQuery = t.Object(
  { locale: localeCode },
  { additionalProperties: false },
);
export type localeQuery = UnwrapSchema<typeof localeQuery>;

export const localized = <T extends TSchema>(schema: T) =>
  t.Record(localeCode, schema, {
    minProperties: 1,
    additionalProperties: false,
  });

export const localizedEdit = <T extends TSchema>(schema: T) =>
  t.Record(localeCode, t.Nullable(schema), {
    minProperties: 1,
    additionalProperties: false,
  });

export const translated = t.Record(t.String(), t.String());

export const uniquePerLocale = (texts: Record<string, string | null>[]) => {
  const pairs = texts.flatMap((text) =>
    Object.entries(text).flatMap(([locale, value]) =>
      value === null ? [] : [`${locale}:${value}`],
    ),
  );
  return new Set(pairs).size === pairs.length;
};

export const LANGUAGES = {
  ar: "arabic",
  ca: "catalan",
  da: "danish",
  de: "german",
  el: "greek",
  en: "english",
  es: "spanish",
  eu: "basque",
  fi: "finnish",
  fr: "french",
  ga: "irish",
  hi: "hindi",
  hu: "hungarian",
  hy: "armenian",
  id: "indonesian",
  it: "italian",
  lt: "lithuanian",
  nb: "norwegian",
  ne: "nepali",
  nl: "dutch",
  pt: "portuguese",
  ro: "romanian",
  ru: "russian",
  sr: "serbian",
  sv: "swedish",
  ta: "tamil",
  tr: "turkish",
  yi: "yiddish",
} as const;
export type languageCode = keyof typeof LANGUAGES;

export const postBody = t.Object(
  {
    code: t.UnionEnum(
      Object.keys(LANGUAGES) as [languageCode, ...languageCode[]],
    ),
  },
  { additionalProperties: false },
);
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.Object(
  {
    enabled: t.Optional(t.Boolean()),
    isDefault: t.Optional(t.Literal(true)),
  },
  { additionalProperties: false, minProperties: 1 },
);
export type patchBody = UnwrapSchema<typeof patchBody>;

export const localeParams = t.Object({ code: localeCode });
export type localeParams = UnwrapSchema<typeof localeParams>;

export const localeResult = t.Object(
  {
    code: t.String(),
    enabled: t.Boolean(),
    isDefault: t.Boolean(),
  },
  { additionalProperties: false },
);
export type localeResult = UnwrapSchema<typeof localeResult>;
