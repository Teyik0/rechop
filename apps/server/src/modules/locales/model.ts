import type { AnySchema, UnwrapSchema } from "elysia";
import { t } from "elysia";
import type { TProperties, TSchema } from "typebox";

import { keyedProblem, listOf, operationsOf, repeated } from "../shared";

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

const CODE_LIST = LANGUAGE_CODES.join(", ");

export const localeCode = t.UnionEnum(LANGUAGE_CODES, {
  error: `Use the code of a language: ${CODE_LIST}.`,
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

export const translated = localized(t.String());

export const translation = <T extends TProperties>(fields: T) => {
  const problem = keyedProblem("A translation", "locale", Object.keys(fields));
  return t.Refine(
    t.Object({ locale: localeCode, ...fields }, { additionalProperties: true }),
    (item: object) => !problem(item),
    problem,
  );
};

export const translationList = <T extends TSchema>(item: T) =>
  t.Refine(
    t.Array(item, { minItems: 1, maxItems: LANGUAGE_CODES.length }),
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
  operationsOf(
    "Translations",
    {
      create: listOf(create, LANGUAGE_CODES.length),
      update: listOf(update, LANGUAGE_CODES.length),
      delete: listOf(localeCode, LANGUAGE_CODES.length),
    },
    (edits) => {
      const twice = repeated(editedLocales(edits as TranslationEdits));
      return twice
        ? `A language comes once across create, update and delete: "${twice}" is sent more than once.`
        : "";
    },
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
  { additionalProperties: false },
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
