import type { AnySchema, UnwrapSchema } from "elysia";
import { t } from "elysia";
import type { TSchema } from "typebox";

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

const LANGUAGE_CODES = Object.keys(LANGUAGES) as [
  languageCode,
  ...languageCode[],
];

export const localeEntries = <V>(texts: { [code in languageCode]?: V }) =>
  LANGUAGE_CODES.flatMap((code) => {
    const text = texts[code];
    return text === undefined ? [] : [[code, text] as const];
  });

export const LOCALE_CODE = new RegExp(`^(?:${LANGUAGE_CODES.join("|")})$`, "u");

export const localeCode = t.UnionEnum(LANGUAGE_CODES, {
  error: "Use the code of a language from the list.",
});

export const localeQuery = t.Object(
  { locale: localeCode },
  { additionalProperties: false },
);
export type localeQuery = UnwrapSchema<typeof localeQuery>;

const unknownCodes = (texts: object) =>
  Object.keys(texts).filter((code) => !LOCALE_CODE.test(code));

export const localized = <T extends TSchema & AnySchema>(schema: T) =>
  t.Unsafe<{ [code in languageCode]?: UnwrapSchema<T> }>(
    t.Refine(
      t.Record(t.String({ pattern: LOCALE_CODE.source }), schema, {
        minProperties: 1,
        additionalProperties: true,
      }),
      (texts: object) => unknownCodes(texts).length === 0,
      (texts: object) =>
        `No language ${unknownCodes(texts).join(", ")}. Use one of ${LANGUAGE_CODES.join(", ")}.`,
    ),
  );

export const localizedEdit = <T extends TSchema>(schema: T) =>
  localized(t.Nullable(schema));

export const translated = localized(t.String());

export const uniquePerLocale = (
  texts: { [code in languageCode]?: string | null }[],
) => {
  const pairs = texts.flatMap((text) =>
    Object.entries(text).flatMap(([locale, value]) =>
      value === null ? [] : [`${locale}:${value}`],
    ),
  );
  return new Set(pairs).size === pairs.length;
};

export const postBody = t.Object(
  {
    code: localeCode,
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
    code: localeCode,
    enabled: t.Boolean(),
    isDefault: t.Boolean(),
  },
  { additionalProperties: false },
);
export type localeResult = UnwrapSchema<typeof localeResult>;
