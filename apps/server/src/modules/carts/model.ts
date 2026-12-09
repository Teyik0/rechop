import type { UnwrapSchema } from "elysia";

import { discountCode } from "../discounts/model";
import { MAX_QUANTITY } from "../orders/constants";
import {
  cartItem,
  checkoutBody as orderCheckoutBody,
  checkoutItems,
  distinctChoices,
} from "../orders/model";
import { t, uuid } from "../shared";

const quantity = t.Integer({ minimum: 1, maximum: MAX_QUANTITY });

export const patchBody = t.Refine(
  t.ObjectClosed(
    {
      items: t.Optional(
        t.ObjectClosed(
          {
            add: t.Optional(
              t.Array(cartItem, {
                minItems: 1,
                maxItems: 100,
                description:
                  "Units to add: an item with the same variant and the same choices as a line raises its quantity, any other item becomes a new line.",
              }),
            ),
            set: t.Optional(
              t.Array(t.ObjectClosed({ id: uuid, quantity }), {
                minItems: 1,
                maxItems: 100,
                description: "The total quantity wanted for each line, by id.",
              }),
            ),
            remove: t.Optional(
              t.Array(uuid, {
                minItems: 1,
                maxItems: 100,
                uniqueItems: true,
                description: "Ids of the lines to remove.",
              }),
            ),
          },
          { minProperties: 1 },
        ),
      ),
      discountCode: t.Optional(t.Nullable(discountCode)),
    },
    {
      minProperties: 1,
      description:
        "Each line id at most once across set and remove, and each choice once per item.",
    },
  ),
  ({ items }) => {
    const ids = [
      ...(items?.set ?? []).map(({ id }) => id),
      ...(items?.remove ?? []),
    ];
    return (
      new Set(ids).size === ids.length &&
      (items?.add ?? []).every(distinctChoices)
    );
  },
  () => "A line can only appear once per patch, and a choice once per item",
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
  t.Literal("BUNDLE_ONLY"),
  t.Literal("CHOICE_INCOMPLETE"),
  t.Literal("CHOICE_UNAVAILABLE"),
]);

export const pickedChoice = t.ObjectClosed({
  slotId: uuid,
  optionId: uuid,
  variantId: t.Nullable(uuid),
  quantity: t.Integer(),
  name: t.String(),
  variantName: t.Nullable(t.String()),
  priceDelta: t.Integer(),
});
export type LineIssue = UnwrapSchema<typeof LineIssue>;

export const cart = t.ObjectClosed({
  lines: t.ArrayUnbounded(
    t.ObjectClosed({
      id: t.Nullable(uuid),
      variantId: uuid,
      selections: t.ArrayUnbounded(pickedChoice),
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
