import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import type { textEdits, textTranslation } from "../locales/model";
import {
  localeCode,
  textEdits as textEditsSchema,
  textTranslations,
  translated,
  uniquePerLocale,
  written,
} from "../locales/model";
import {
  imageResult,
  MAX_ATTRIBUTE_VALUES,
  MAX_ATTRIBUTES,
  nameLowerPattern,
  nameLowerPatternWithNumber,
  onceEach,
  skip,
  take,
  uuid,
} from "../shared";

export const getQuery = t.Object(
  {
    locale: localeCode,
    skip,
    take: take(25),
    name: t.Optional(t.String({ maxLength: 100, pattern: "^[^\\u0000]*$" })),
  },
  { additionalProperties: false },
);
export type getQuery = UnwrapSchema<typeof getQuery>;

export const valueCreate = t.Object(
  { translations: textTranslations(nameLowerPatternWithNumber) },
  { additionalProperties: false },
);

const attributeValues = t.Refine(
  t.Array(valueCreate, { minItems: 1, maxItems: MAX_ATTRIBUTE_VALUES }),
  (values: { translations: textTranslation[] }[]) =>
    uniquePerLocale(values.map(({ translations }) => translations)),
  () => "Attribute values must be unique in each language",
);

export const postAttribute = t.Object(
  {
    translations: textTranslations(nameLowerPattern),
    values: attributeValues,
  },
  { additionalProperties: false },
);
export const uniqueAttributeNames = (
  attributes: { translations?: textTranslation[] | textEdits }[],
) =>
  uniquePerLocale(
    attributes.map(({ translations }) =>
      Array.isArray(translations) ? translations : written(translations),
    ),
  );
export const uniqueAttributeNamesMessage = () =>
  "Attribute names must be unique within a category, in each language";

export const postAttributes = t.Refine(
  t.Array(postAttribute, { minItems: 1, maxItems: MAX_ATTRIBUTES }),
  uniqueAttributeNames,
  uniqueAttributeNamesMessage,
);
export type postAttribute = UnwrapSchema<typeof postAttributes>;

export const postBody = t.Object(
  {
    translations: textTranslations(nameLowerPattern),
    file: t.File({ type: "image/*", maxSize: "7m" }),
    attributes: t.Optional(postAttributes),
  },
  { additionalProperties: false },
);
export type postBody = UnwrapSchema<typeof postBody>;

export const attributeValueOperations = t.Refine(
  t.Object(
    {
      create: t.Optional(
        t.Array(valueCreate, {
          minItems: 1,
          maxItems: MAX_ATTRIBUTE_VALUES,
        }),
      ),
      update: t.Optional(
        t.Array(
          t.Object(
            {
              id: uuid,
              translations: textEditsSchema(nameLowerPatternWithNumber),
            },
            { additionalProperties: false },
          ),
          {
            minItems: 1,
            maxItems: MAX_ATTRIBUTE_VALUES,
          },
        ),
      ),
      delete: t.Optional(
        t.Array(uuid, {
          minItems: 1,
          maxItems: MAX_ATTRIBUTE_VALUES,
          uniqueItems: true,
        }),
      ),
    },
    { additionalProperties: false },
  ),
  (operations) => {
    const { create = [], update = [] } = operations;
    return (
      onceEach(operations) &&
      uniquePerLocale([
        ...create.map(({ translations }) => translations),
        ...update.map(({ translations }) => written(translations)),
      ])
    );
  },
  () =>
    "Attribute values must be unique in each language and can only be updated or deleted once per request",
);
export type attributeValueOperations = UnwrapSchema<
  typeof attributeValueOperations
>;

export const attributeOperations = t.Refine(
  t.Object(
    {
      create: t.Optional(postAttributes),
      update: t.Optional(
        t.Array(
          t.Object(
            {
              id: t.String({ format: "uuid" }),
              translations: t.Optional(textEditsSchema(nameLowerPattern)),
              values: t.Optional(attributeValueOperations),
            },
            { additionalProperties: false },
          ),
          { minItems: 1, maxItems: MAX_ATTRIBUTES },
        ),
      ),
      delete: t.Optional(
        t.Array(uuid, {
          minItems: 1,
          maxItems: MAX_ATTRIBUTES,
          uniqueItems: true,
        }),
      ),
    },
    { additionalProperties: false },
  ),
  (operations) => {
    const { create = [], update = [] } = operations;
    return onceEach(operations) && uniqueAttributeNames([...create, ...update]);
  },
  () =>
    "Attribute names must be unique in each language and attributes can only be updated or deleted once per request",
);
export type attributeOperations = UnwrapSchema<typeof attributeOperations>;

export const patchBody = t.Object(
  {
    translations: t.Optional(textEditsSchema(nameLowerPattern)),
    file: t.Optional(t.File({ type: "image/*", maxSize: "7m" })),
    attributes: t.Optional(attributeOperations),
  },
  { additionalProperties: false },
);
export type patchBody = UnwrapSchema<typeof patchBody>;

const timestamps = { createdAt: t.Date(), updatedAt: t.Date() };

const categoryShape = <
  T extends typeof translated | ReturnType<typeof t.String>,
>(
  text: T,
) =>
  t.Object(
    {
      id: uuid,
      name: text,
      image: imageResult,
      attributes: t.Array(
        t.Object(
          {
            id: uuid,
            name: text,
            values: t.Array(
              t.Object(
                { id: uuid, value: text, ...timestamps },
                { additionalProperties: false },
              ),
            ),
            ...timestamps,
          },
          { additionalProperties: false },
        ),
      ),
      ...timestamps,
    },
    { additionalProperties: false },
  );

export const categoryResult = categoryShape(translated);
export type categoryResult = UnwrapSchema<typeof categoryResult>;

export const publicCategoryResult = categoryShape(t.String());
export type publicCategoryResult = UnwrapSchema<typeof publicCategoryResult>;

export function adminCategory<T extends { name: unknown }>(category: T) {
  if (typeof category.name !== "object") {
    throw new Error("This view has a single language: sign in as an admin.");
  }
  return category as Extract<T, { name: object }>;
}
