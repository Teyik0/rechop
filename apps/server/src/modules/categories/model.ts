import type { UnwrapSchema } from "elysia";

import type { textEdits, textTranslation } from "../locales/model";
import {
  localeCode,
  textEdits as textEditsSchema,
  textTranslations,
  translated,
  uniquePerLocale,
  written,
} from "../locales/model";
import { taxRate } from "../products/model";
import type { ImageSource } from "../shared";
import {
  catalogName,
  imageFile,
  imageLink,
  imageResult,
  MAX_ATTRIBUTE_VALUES,
  MAX_ATTRIBUTES,
  oneSource,
  oneSourceMessage,
  skip,
  t,
  take,
  uuid,
} from "../shared";

export const getQuery = t.ObjectClosed({
  locale: localeCode,
  skip,
  take: take(25),
  name: t.Optional(t.String({ maxLength: 100, pattern: "^[^\\u0000]*$" })),
});
export type getQuery = UnwrapSchema<typeof getQuery>;

const valueName = textTranslations(catalogName);

const attributeValues = t.Refine(
  t.Array(t.ObjectClosed({ translations: valueName }), {
    minItems: 1,
    maxItems: MAX_ATTRIBUTE_VALUES,
    description: "Values are unique in each language.",
  }),
  (values: { translations: textTranslation[] }[]) =>
    uniquePerLocale(values.map(({ translations }) => translations)),
  () => "Attribute values must be unique in each language",
);

const postAttribute = t.ObjectClosed({
  translations: textTranslations(catalogName),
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
  t.Array(postAttribute, {
    minItems: 1,
    maxItems: MAX_ATTRIBUTES,
    description: "Attribute names are unique in each language.",
  }),
  uniqueAttributeNames,
  uniqueAttributeNamesMessage,
);
export type postAttribute = UnwrapSchema<typeof postAttributes>;

const defaultTaxRate = t.With(taxRate, {
  description:
    "The French VAT rate a new product of the category takes when it names none, in hundredths of a percent: 2000 = 20 %, 1000 = 10 %, 550 = 5.5 %, 210 = 2.1 %. Changing it leaves the products already created as they are.",
});

const hasSource = (body: ImageSource) =>
  Boolean(body.file ?? body.url) && oneSource(body);

export const postBody = t.Refine(
  t.ObjectClosed(
    {
      translations: textTranslations(catalogName),
      file: t.Optional(imageFile),
      url: t.Optional(imageLink),
      attributes: t.Optional(postAttributes),
      defaultTaxRate: t.Optional(defaultTaxRate),
    },
    { description: "Its image is required, as file or url." },
  ),
  hasSource,
  () => "Send the image of the category, as file or url",
);
export type postBody = UnwrapSchema<typeof postBody>;

export const attributeOperations = t.Refine(
  t.CrudOperations(
    "Attribute",
    postAttribute,
    t.ObjectClosed({
      id: uuid,
      translations: textEditsSchema(catalogName),
    }),
    MAX_ATTRIBUTES,
    "Attribute names are unique in each language.",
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
  t.CrudOperations(
    "Attribute value",
    t.ObjectClosed({
      attributeId: uuid,
      translations: valueName,
    }),
    t.ObjectClosed({
      id: uuid,
      translations: textEditsSchema(catalogName),
    }),
    MAX_ATTRIBUTES * MAX_ATTRIBUTE_VALUES,
    "New values of one attribute are unique in each language.",
  ),
  ({ create }) => !sameAttributeValues(create),
  ({ create }) =>
    `The new values of attribute ${sameAttributeValues(create)} must be unique in each language.`,
);
export type valueOperations = UnwrapSchema<typeof valueOperations>;

export const patchBody = t.Refine(
  t.ObjectClosed({
    translations: t.Optional(textEditsSchema(catalogName)),
    file: t.Optional(imageFile),
    url: t.Optional(imageLink),
    attributes: t.Optional(attributeOperations),
    values: t.Optional(valueOperations),
    defaultTaxRate: t.Optional(defaultTaxRate),
    position: t.Optional(
      t.Integer({
        minimum: 0,
        maximum: 2_147_483_647,
        description:
          "Its new place in the list, from 0 for the first; past the end puts it last. The others keep their order.",
      }),
    ),
  }),
  oneSource,
  oneSourceMessage,
);
export type patchBody = UnwrapSchema<typeof patchBody>;

const timestamps = { createdAt: t.Date(), updatedAt: t.Date() };

const categoryFields = <
  T extends typeof translated | ReturnType<typeof t.String>,
>(
  text: T,
) => ({
  id: uuid,
  version: t.Integer(),
  name: text,
  image: imageResult,
  attributes: t.ArrayUnbounded(
    t.ObjectClosed({
      id: uuid,
      name: text,
      values: t.ArrayUnbounded(
        t.ObjectClosed({ id: uuid, value: text, ...timestamps }),
      ),
      ...timestamps,
    }),
  ),
  ...timestamps,
});

export const categoryResult = t.ObjectClosed({
  ...categoryFields(translated),
  defaultTaxRate,
});
export type categoryResult = UnwrapSchema<typeof categoryResult>;

export const listedCategory = t.ObjectClosed({
  ...categoryFields(t.String()),
  defaultTaxRate,
});
export type listedCategory = UnwrapSchema<typeof listedCategory>;

export const publicCategoryResult = t.ObjectClosed(categoryFields(t.String()));
export type publicCategoryResult = UnwrapSchema<typeof publicCategoryResult>;

export function adminCategory<T extends { name: unknown }>(category: T) {
  if (typeof category.name !== "object") {
    throw new Error("This view has a single language: sign in as an admin.");
  }
  return category as Extract<T, { name: object }>;
}
