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
  closed,
  imageResult,
  MAX_ATTRIBUTE_VALUES,
  MAX_ATTRIBUTES,
  nameLowerPattern,
  nameLowerPatternWithNumber,
  operations,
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

const valueName = textTranslations(nameLowerPatternWithNumber);

const attributeValues = t.Refine(
  t.Array(closed("A new attribute value", { translations: valueName }), {
    minItems: 1,
    maxItems: MAX_ATTRIBUTE_VALUES,
  }),
  (values: { translations: textTranslation[] }[]) =>
    uniquePerLocale(values.map(({ translations }) => translations)),
  () => "Attribute values must be unique in each language",
);

const postAttribute = closed("A new attribute", {
  translations: textTranslations(nameLowerPattern),
  values: attributeValues,
});

export const uniqueAttributeNames = (
  attributes: { translations: textTranslation[] | textEdits }[],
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

export const postBody = closed("A new category", {
  translations: textTranslations(nameLowerPattern),
  file: t.File({ type: "image/*", maxSize: "7m" }),
  attributes: t.Optional(postAttributes),
});
export type postBody = UnwrapSchema<typeof postBody>;

export const attributeOperations = t.Refine(
  operations(
    "Attribute",
    postAttribute,
    closed("An attribute update", {
      id: uuid,
      translations: textEditsSchema(nameLowerPattern),
    }),
    MAX_ATTRIBUTES,
  ),
  ({ create = [], update = [] }) =>
    uniqueAttributeNames([...create, ...update]),
  uniqueAttributeNamesMessage,
);
export type attributeOperations = UnwrapSchema<typeof attributeOperations>;

const sameAttributeValues = (
  created: { attributeId: string; translations: textTranslation[] }[] = [],
) =>
  [...new Set(created.map(({ attributeId }) => attributeId))].find(
    (attributeId) =>
      !uniquePerLocale(
        created.flatMap((value) =>
          value.attributeId === attributeId ? [value.translations] : [],
        ),
      ),
  );

export const valueOperations = t.Refine(
  operations(
    "Attribute value",
    closed("A new attribute value", {
      attributeId: uuid,
      translations: valueName,
    }),
    closed("An attribute value update", {
      id: uuid,
      translations: textEditsSchema(nameLowerPatternWithNumber),
    }),
    MAX_ATTRIBUTES * MAX_ATTRIBUTE_VALUES,
  ),
  ({ create }) => !sameAttributeValues(create),
  ({ create }) =>
    `The new values of attribute ${sameAttributeValues(create)} must be unique in each language.`,
);
export type valueOperations = UnwrapSchema<typeof valueOperations>;

export const patchBody = closed("A category update", {
  translations: t.Optional(textEditsSchema(nameLowerPattern)),
  file: t.Optional(t.File({ type: "image/*", maxSize: "7m" })),
  attributes: t.Optional(attributeOperations),
  values: t.Optional(valueOperations),
});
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
      version: t.Integer(),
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
