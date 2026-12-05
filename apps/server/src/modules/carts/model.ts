import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import { discountCode } from "../discounts/model";
import {
  checkoutBody as orderCheckoutBody,
  checkoutItems,
} from "../orders/model";
import { uuid } from "../shared";

const quantity = t.Integer({ minimum: 1, maximum: 10_000 });

export const itemParams = t.Object(
  { variantId: uuid },
  { additionalProperties: false },
);
export type itemParams = UnwrapSchema<typeof itemParams>;

export const setItemBody = t.Object(
  { quantity },
  { additionalProperties: false },
);
export type setItemBody = UnwrapSchema<typeof setItemBody>;

export const discountBody = t.Object(
  { code: discountCode },
  { additionalProperties: false },
);
export type discountBody = UnwrapSchema<typeof discountBody>;

export const mergeBody = t.Object(
  { items: checkoutItems },
  { additionalProperties: false },
);
export type mergeBody = UnwrapSchema<typeof mergeBody>;

export const checkoutBody = t.Pick(orderCheckoutBody, ["shippingAddress"], {
  additionalProperties: false,
});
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
          addedBy: t.Nullable(t.String()),
        },
        { additionalProperties: false },
      ),
    ),
    discount: t.Nullable(
      t.Object(
        { code: t.String(), problem: t.Nullable(t.String()) },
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
