import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import { localized, localizedEdit } from "../locales/model";
import { uuid } from "../shared";

export const handle = t.String({
  pattern: "^[a-z0-9]+(?:-[a-z0-9]+)*$",
  maxLength: 64,
});

const collectionTranslation = t.Object(
  { handle, name: t.String({ minLength: 1, maxLength: 120 }) },
  { additionalProperties: false },
);
export type collectionTranslation = UnwrapSchema<typeof collectionTranslation>;

/** Ordered: the array index is the display position. */
const productIds = t.Array(uuid, { uniqueItems: true, maxItems: 100 });

export const postBody = t.Object(
  {
    translations: localized(collectionTranslation),
    productIds: t.Optional(productIds),
  },
  { additionalProperties: false },
);
export type postBody = UnwrapSchema<typeof postBody>;

export const patchBody = t.Object(
  {
    translations: t.Optional(
      localizedEdit(
        t.Partial(collectionTranslation, {
          additionalProperties: false,
          minProperties: 1,
        }),
      ),
    ),
    productIds: t.Optional(productIds),
  },
  { minProperties: 1, additionalProperties: false },
);
export type patchBody = UnwrapSchema<typeof patchBody>;

export const collectionResult = t.Object(
  {
    id: uuid,
    translations: t.Record(t.String(), collectionTranslation),
    productIds: t.Array(uuid),
    version: t.Integer(),
    createdAt: t.Date(),
    updatedAt: t.Date(),
  },
  { additionalProperties: false },
);
export type collectionResult = UnwrapSchema<typeof collectionResult>;
