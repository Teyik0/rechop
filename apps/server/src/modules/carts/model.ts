import type { UnwrapSchema } from "elysia";

import { discountCode } from "../discounts/model";
import { MAX_QUANTITY } from "../orders/constants";
import {
  checkoutBody as orderCheckoutBody,
  checkoutItems,
} from "../orders/model";
import { t, uuid } from "../shared";

const line = t.ObjectClosed({
  variantId: uuid,
  quantity: t.Integer({ minimum: 1, maximum: MAX_QUANTITY }),
});

export const patchBody = t.Refine(
  t.ObjectClosed(
    {
      items: t.Optional(
        t.ObjectClosed(
          {
            add: t.Optional(t.Array(line, { minItems: 1, maxItems: 100 })),
            set: t.Optional(t.Array(line, { minItems: 1, maxItems: 100 })),
            remove: t.Optional(
              t.Array(uuid, { minItems: 1, maxItems: 100, uniqueItems: true }),
            ),
          },
          { minProperties: 1 },
        ),
      ),
      discountCode: t.Optional(t.Nullable(discountCode)),
    },
    {
      minProperties: 1,
      description: "Each variant at most once across add, set and remove.",
    },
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

export const itemsBody = t.ObjectClosed({ items: checkoutItems });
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

export const cart = t.ObjectClosed({
  lines: t.ArrayUnbounded(
    t.ObjectClosed({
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
      contents: t.ArrayUnbounded(
        t.ObjectClosed({
          productId: uuid,
          variantId: uuid,
          productName: t.String(),
          productSlug: t.Nullable(t.String()),
          variantName: t.Nullable(t.String()),
          quantity: t.Integer({ minimum: 1 }),
        }),
        {
          description: "What one unit of a bundle holds; empty for other lines",
        },
      ),
    }),
  ),
  discount: t.Nullable(
    t.ObjectClosed({
      code: t.String(),
      problem: t.Nullable(t.String()),
      missing: t.Nullable(t.Integer({ minimum: 0 })),
    }),
  ),
  subtotalAmount: t.Integer(),
  discountAmount: t.Integer(),
  shippingAmount: t.Integer(),
  totalAmount: t.Integer(),
  blockedBy: t.Nullable(t.String()),
});
export type cart = UnwrapSchema<typeof cart>;

export const mergeResult = t.ObjectClosed({
  cart,
  skipped: t.ArrayUnbounded(uuid),
});
export type mergeResult = UnwrapSchema<typeof mergeResult>;
