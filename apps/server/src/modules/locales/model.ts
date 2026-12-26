import type { AnySchema, UnwrapSchema } from "elysia";
import type { TProperties, TSchema } from "typebox";

import { fieldHint, repeated, someField, t } from "../shared";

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

export const LANGUAGE_CODES = Object.keys(LANGUAGES) as [
  languageCode,
  ...languageCode[],
];

export const MAX_LOCALES = LANGUAGE_CODES.length;

export const localeEntries = <V>(texts: { [code in languageCode]?: V }) =>
  LANGUAGE_CODES.flatMap((code) => {
    const text = texts[code];
    return text === undefined ? [] : [[code, text] as const];
  });

export const LOCALE_CODE = new RegExp(`^(?:${LANGUAGE_CODES.join("|")})$`, "u");

export const localeCode = t.UnionEnum(LANGUAGE_CODES);

export const localeQuery = t.ObjectClosed({ locale: localeCode });
export type localeQuery = UnwrapSchema<typeof localeQuery>;

export const localized = <T extends TSchema & AnySchema>(
  schema: T,
  minProperties = 1,
) =>
  t.Unsafe<{ [code in languageCode]?: UnwrapSchema<T> }>(
    t.Partial(
      t.Record(t.Union(LANGUAGE_CODES.map((code) => t.Literal(code))), schema),
      { additionalProperties: false, minProperties },
    ),
  );

export const translated = localized(t.String());

export const translation = <T extends TProperties>(fields: T) => {
  const names = Object.keys(fields);
  const empty = someField("locale", names);
  return t.Refine(
    t.ObjectClosed(
      { locale: localeCode, ...fields },
      { description: fieldHint("locale", names) },
    ),
    (item: object) => !empty(item),
    empty,
  );
};

export const translationList = <T extends TSchema>(item: T) =>
  t.Refine(
    t.Array(item, {
      minItems: 1,
      maxItems: LANGUAGE_CODES.length,
      description: "Each language at most once.",
    }),
    (items: { locale: languageCode }[]) =>
      !repeated(items.map(({ locale }) => locale)),
    (items: { locale: languageCode }[]) =>
      `Each language comes once: "${repeated(items.map(({ locale }) => locale))}" is sent twice.`,
  );

export interface TranslationEdits<
  C extends { locale: languageCode } = { locale: languageCode },
  U extends { locale: languageCode } = C,
> {
  create?: C[];
  delete?: languageCode[];
  update?: U[];
}

export const editedLocales = ({
  create = [],
  update = [],
  delete: removed = [],
}: TranslationEdits) => [
  ...create.map(({ locale }) => locale),
  ...update.map(({ locale }) => locale),
  ...removed,
];

export const translationEdits = <C extends TSchema, U extends TSchema>(
  create: C,
  update: U,
) =>
  t.Operations(
    {
      create: t.OptionalArray(create, LANGUAGE_CODES.length),
      update: t.OptionalArray(update, LANGUAGE_CODES.length),
      delete: t.OptionalArray(localeCode, LANGUAGE_CODES.length),
    },
    (edits) => {
      const twice = repeated(editedLocales(edits as TranslationEdits));
      return twice
        ? `A language comes once across create, update and delete: "${twice}" is sent more than once.`
        : "";
    },
    "Each language at most once across create, update and delete.",
  );

export const textTranslations = <T extends TSchema>(name: T) =>
  translationList(translation({ name }));

export const textEdits = <T extends TSchema>(name: T) =>
  translationEdits(translation({ name }), translation({ name }));

export interface textTranslation {
  locale: languageCode;
  name: string;
}
export type textEdits = TranslationEdits<textTranslation>;

export const written = <T extends { locale: languageCode }>(
  edits: TranslationEdits<T> | undefined,
) => [...(edits?.create ?? []), ...(edits?.update ?? [])];

export const uniquePerLocale = (lists: textTranslation[][]) => {
  const pairs = lists.flatMap((list) =>
    list.map(({ locale, name }) => `${locale}:${name}`),
  );
  return new Set(pairs).size === pairs.length;
};

export const postBody = t.ObjectClosed({
  code: localeCode,
});
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.ObjectClosed({
  enabled: t.Optional(t.Boolean()),
  isDefault: t.Optional(t.Literal(true)),
});
export type patchBody = UnwrapSchema<typeof patchBody>;

export const localeParams = t.Object({ code: localeCode });
export type localeParams = UnwrapSchema<typeof localeParams>;

export const localeResult = t.ObjectClosed({
  code: localeCode,
  enabled: t.Boolean(),
  isDefault: t.Boolean(),
});
export type localeResult = UnwrapSchema<typeof localeResult>;
