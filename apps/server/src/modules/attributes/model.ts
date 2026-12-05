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
  MAX_ATTRIBUTE_VALUES,
  nameLowerPattern,
  nameLowerPatternWithNumber,
  skip,
  take,
  uuid,
} from "../shared";

export const getQuery = t.Object(
  {
    locale: localeCode,
    categoryId: t.Optional(uuid),
    skip,
    take: take(100),
  },
  { additionalProperties: false },
);
export type getQuery = UnwrapSchema<typeof getQuery>;

export const postBody = t.Object(
  {
    name: localized(nameLowerPattern),
    categoryId: t.String({ format: "uuid" }),
    values: t.Refine(
      t.Array(localized(nameLowerPatternWithNumber), {
        minItems: 1,
        maxItems: MAX_ATTRIBUTE_VALUES,
      }),
      uniquePerLocale,
      () => "Attribute values must be unique in each language",
    ),
  },
  { additionalProperties: false },
);
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.Object(
  { name: localizedEdit(nameLowerPattern) },
  { additionalProperties: false },
);
export type patchBody = UnwrapSchema<typeof patchBody>;

const timestamps = { createdAt: t.Date(), updatedAt: t.Date() };

const valueResult = <T extends typeof translated | ReturnType<typeof t.String>>(
  text: T,
) =>
  t.Object(
    { id: uuid, attributeId: uuid, value: text, ...timestamps },
    { additionalProperties: false },
  );

export const attributeResult = t.Object(
  {
    id: uuid,
    name: translated,
    category: t.Object(
      { id: uuid, name: translated, imageId: uuid, ...timestamps },
      { additionalProperties: false },
    ),
    values: t.Array(valueResult(translated), { minItems: 1 }),
    ...timestamps,
  },
  { additionalProperties: false },
);
export type attributeResult = UnwrapSchema<typeof attributeResult>;

export const publicAttributeResult = t.Object(
  {
    id: uuid,
    name: t.String(),
    category: t.Object(
      { id: uuid, name: t.String(), imageId: uuid, ...timestamps },
      { additionalProperties: false },
    ),
    values: t.Array(valueResult(t.String()), { minItems: 1 }),
    ...timestamps,
  },
  { additionalProperties: false },
);
export type publicAttributeResult = UnwrapSchema<typeof publicAttributeResult>;
