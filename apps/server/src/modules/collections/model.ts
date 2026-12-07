import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import { textEdits, textTranslations, translated } from "../locales/model";
import { uuid } from "../shared";

export const handle = t.String({
  pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
  maxLength: 64,
});

export const collectionName = t.String({ minLength: 1, maxLength: 120 });

/** Ordered: the array index is the display position. */
const productIds = t.Array(uuid, { uniqueItems: true, maxItems: 100 });

export const postBody = t.Object(
  {
    handle,
    translations: textTranslations(collectionName),
    productIds: t.Optional(productIds),
  },
  { additionalProperties: false },
);
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.Object(
  {
    handle: t.Optional(handle),
    translations: t.Optional(textEdits(collectionName)),
    productIds: t.Optional(productIds),
  },
  { minProperties: 1, additionalProperties: false },
);
export type patchBody = UnwrapSchema<typeof patchBody>;

export const collectionResult = t.Object(
  {
    id: uuid,
    handle,
    name: translated,
    productIds: t.Array(uuid),
    version: t.Integer(),
    createdAt: t.Date(),
    updatedAt: t.Date(),
  },
  { additionalProperties: false },
);
export type collectionResult = UnwrapSchema<typeof collectionResult>;
