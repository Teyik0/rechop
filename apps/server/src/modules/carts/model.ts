import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import { discountCode } from "../discounts/model";
import { MAX_QUANTITY } from "../orders/constants";
import {
  checkoutBody as orderCheckoutBody,
  checkoutItems,
} from "../orders/model";
import { uuid } from "../shared";

const line = t.Object(
  {
    variantId: uuid,
    quantity: t.Integer({ minimum: 1, maximum: MAX_QUANTITY }),
  },
  { additionalProperties: false },
);

export const patchBody = t.Refine(
  t.Object(
    {
      items: t.Optional(
        t.Object(
          {
            add: t.Optional(t.Array(line, { minItems: 1, maxItems: 100 })),
            set: t.Optional(t.Array(line, { minItems: 1, maxItems: 100 })),
            remove: t.Optional(
              t.Array(uuid, { minItems: 1, maxItems: 100, uniqueItems: true }),
            ),
          },
          { additionalProperties: false, minProperties: 1 },
        ),
      ),
      discountCode: t.Optional(t.Nullable(discountCode)),
    },
    { additionalProperties: false, minProperties: 1 },
  ),
  ({ items }) => {
    const ids = [
      ...(items?.add ?? []).map(({ variantId }) => variantId),
      ...(items?.set ?? []).map(({ variantId }) => variantId),
      ...(items?.remove ?? []),
    ];
    return new Set(ids).size === ids.length;
  },
  () => "A variant can only appear once per patch",
);
export type patchBody = UnwrapSchema<typeof patchBody>;

export const itemsBody = t.Object(
  { items: checkoutItems },
  { additionalProperties: false },
);
export type itemsBody = UnwrapSchema<typeof itemsBody>;

export const checkoutBody = t.Pick(
  orderCheckoutBody,
  ["shippingAddress", "addressConfirmed", "locale"],
  { additionalProperties: false },
);
export type checkoutBody = UnwrapSchema<typeof checkoutBody>;

export const LineIssue = t.Union([
  t.Literal("UNAVAILABLE"),
  t.Literal("INSUFFICIENT_STOCK"),
]);
export type LineIssue = UnwrapSchema<typeof LineIssue>;

export const cart = t.Object(
  {
    lines: t.Array(
      t.Object(
        {
          variantId: uuid,
          productId: uuid,
          productName: t.String(),
          productSlug: t.String(),
          productImage: t.Nullable(t.String()),
          variantName: t.Nullable(t.String()),
          variantSku: t.Nullable(t.String()),
          unitPrice: t.Integer(),
          quantity: t.Integer(),
          totalPrice: t.Integer(),
          discountAmount: t.Integer(),
          issue: t.Nullable(LineIssue),
          available: t.Nullable(t.Integer({ minimum: 0 })),
          addedBy: t.Nullable(t.String()),
        },
        { additionalProperties: false },
      ),
    ),
    discount: t.Nullable(
      t.Object(
        {
          code: t.String(),
          problem: t.Nullable(t.String()),
          missing: t.Nullable(t.Integer({ minimum: 0 })),
        },
        { additionalProperties: false },
      ),
    ),
    subtotalAmount: t.Integer(),
    discountAmount: t.Integer(),
    shippingAmount: t.Integer(),
    totalAmount: t.Integer(),
    blockedBy: t.Nullable(t.String()),
  },
  { additionalProperties: false },
);
export type cart = UnwrapSchema<typeof cart>;

export const mergeResult = t.Object(
  { cart, skipped: t.Array(uuid) },
  { additionalProperties: false },
);
export type mergeResult = UnwrapSchema<typeof mergeResult>;
