import type { AnySchema, UnwrapSchema } from "elysia";
import { t } from "elysia";
import type { TProperties, TSchema } from "typebox";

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

const extraFields = (item: object, fields: string[]) =>
  Object.keys(item).filter((key) => key !== "locale" && !fields.includes(key));

export const translation = <T extends TProperties>(fields: T) => {
  const names = Object.keys(fields);
  return t.Refine(
    t.Object({ locale: localeCode, ...fields }, { additionalProperties: true }),
    (item: object) =>
      extraFields(item, names).length === 0 && Object.keys(item).length > 1,
    (item: object) => {
      const extra = extraFields(item, names);
      return extra.length
        ? `A translation has no ${extra.join(", ")}. Send locale with ${names.join(", ")}.`
        : `Send locale with at least one of ${names.join(", ")}.`;
    },
  );
};

const repeated = (codes: languageCode[]) =>
  codes.find((code, index) => codes.indexOf(code) !== index);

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

const OPERATIONS = ["create", "update", "delete"];

export const editedLocales = ({
  create = [],
  update = [],
  delete: removed = [],
}: TranslationEdits) => [
  ...create.map(({ locale }) => locale),
  ...update.map(({ locale }) => locale),
  ...removed,
];

const editsProblem = (edits: TranslationEdits) => {
  const extra = Object.keys(edits).filter((key) => !OPERATIONS.includes(key));
  if (extra.length) {
    return `Translations take only create, update and delete, not ${extra.join(", ")}.`;
  }
  if (!Object.keys(edits).length) {
    return "Send at least one of create, update and delete.";
  }
  const twice = repeated(editedLocales(edits));
  return twice
    ? `A language comes once across create, update and delete: "${twice}" is sent more than once.`
    : "";
};

type AtLeastOneEdit<C, U> =
  | { create: C[]; update?: U[]; delete?: languageCode[] }
  | { create?: C[]; update: U[]; delete?: languageCode[] }
  | { create?: C[]; update?: U[]; delete: languageCode[] };

export const translationEdits = <
  C extends TSchema & AnySchema,
  U extends TSchema & AnySchema,
>(
  create: C,
  update: U,
) =>
  t.Unsafe<AtLeastOneEdit<UnwrapSchema<C>, UnwrapSchema<U>>>(
    t.Refine(
      t.Object(
        {
          create: t.Optional(
            t.Array(create, { minItems: 1, maxItems: LANGUAGE_CODES.length }),
          ),
          update: t.Optional(
            t.Array(update, { minItems: 1, maxItems: LANGUAGE_CODES.length }),
          ),
          delete: t.Optional(
            t.Array(localeCode, {
              minItems: 1,
              maxItems: LANGUAGE_CODES.length,
            }),
          ),
        },
        { additionalProperties: true },
      ),
      (edits: TranslationEdits) => !editsProblem(edits),
      editsProblem,
    ),
  );

export const textTranslations = <T extends TSchema>(name: T) =>
  translationList(translation({ name }));

export const textEdits = <T extends TSchema & AnySchema>(name: T) =>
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
