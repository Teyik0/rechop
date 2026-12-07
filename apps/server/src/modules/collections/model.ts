import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import { textEdits, textTranslations, translated } from "../locales/model";
import { closed, references, uuid } from "../shared";

export const handle = t.String({
  pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
  maxLength: 64,
});

export const collectionName = t.String({ minLength: 1, maxLength: 120 });

export const MAX_COLLECTION_PRODUCTS = 100;

/** Ordered: the array index is the display position. */
const productIds = t.Array(uuid, {
  uniqueItems: true,
  maxItems: MAX_COLLECTION_PRODUCTS,
});

export const postBody = t.Object(
  {
    handle,
    translations: textTranslations(collectionName),
    productIds: t.Optional(productIds),
  },
  { additionalProperties: false },
);
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.Refine(
  closed("A collection update", {
    handle: t.Optional(handle),
    translations: t.Optional(textEdits(collectionName)),
    products: t.Optional(references("Product", MAX_COLLECTION_PRODUCTS)),
    productIds: t.Optional(productIds),
  }),
  ({ productIds: ordered, products }) => !(ordered && products),
  () =>
    "Send products to add and remove some, or productIds to set the whole ordered list, not both.",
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
