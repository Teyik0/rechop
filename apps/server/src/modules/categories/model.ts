import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import {
  localeCode,
  localized,
  localizedEdit,
  translated,
  uniquePerLocale,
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

const attributeValues = t.Refine(
  t.Array(localized(nameLowerPatternWithNumber), {
    minItems: 1,
    maxItems: MAX_ATTRIBUTE_VALUES,
  }),
  uniquePerLocale,
  () => "Attribute values must be unique in each language",
);

export const postAttribute = t.Object(
  {
    name: localized(nameLowerPattern),
    values: attributeValues,
  },
  { additionalProperties: false },
);
export const uniqueAttributeNames = (
  attributes: { name?: Record<string, string | null> }[],
) => uniquePerLocale(attributes.flatMap(({ name }) => (name ? [name] : [])));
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
    name: localized(nameLowerPattern),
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
        t.Array(localized(nameLowerPatternWithNumber), {
          minItems: 1,
          maxItems: MAX_ATTRIBUTE_VALUES,
        }),
      ),
      update: t.Optional(
        t.Array(
          t.Object(
            { id: uuid, value: localizedEdit(nameLowerPatternWithNumber) },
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
      uniquePerLocale([...create, ...update.map(({ value }) => value)])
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
              name: t.Optional(localizedEdit(nameLowerPattern)),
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
    name: t.Optional(localizedEdit(nameLowerPattern)),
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

export const resolveCategory = (
  { name, attributes, ...category }: categoryResult,
  locale: string,
): publicCategoryResult => ({
  ...category,
  name: name[locale] as string,
  attributes: attributes.map((attribute) => ({
    ...attribute,
    name: attribute.name[locale] as string,
    values: attribute.values.map((value) => ({
      ...value,
      value: value.value[locale] as string,
    })),
  })),
});

export function adminCategory<T extends { name: unknown }>(category: T) {
  if (typeof category.name !== "object") {
    throw new Error("This view has a single language: sign in as an admin.");
  }
  return category as Extract<T, { name: Record<string, string> }>;
}
