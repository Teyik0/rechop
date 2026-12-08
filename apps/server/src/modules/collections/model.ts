import type { UnwrapSchema } from "elysia";

import { textEdits, textTranslations, translated } from "../locales/model";
import { t, uuid } from "../shared";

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

export const postBody = t.ObjectClosed({
  handle,
  translations: textTranslations(collectionName),
  productIds: t.Optional(productIds),
});
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.Refine(
  t.ObjectClosed(
    {
      handle: t.Optional(handle),
      translations: t.Optional(textEdits(collectionName)),
      products: t.Optional(t.References("Product", MAX_COLLECTION_PRODUCTS)),
      productIds: t.Optional(productIds),
    },
    { description: "Send products or productIds, not both." },
  ),
  ({ productIds: ordered, products }) => !(ordered && products),
  () =>
    "Send products to add and remove some, or productIds to set the whole ordered list, not both.",
);
export type patchBody = UnwrapSchema<typeof patchBody>;

export const collectionResult = t.ObjectClosed({
  id: uuid,
  handle,
  name: translated,
  productIds: t.ArrayUnbounded(uuid),
  version: t.Integer(),
  createdAt: t.Date(),
  updatedAt: t.Date(),
});
export type collectionResult = UnwrapSchema<typeof collectionResult>;
