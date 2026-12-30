import type { UnwrapSchema } from "elysia";

import {
  discountCode,
  discountKind,
  promotionStatus,
} from "../discounts/model";
import { localeCode } from "../locales/model";
import { address, pickup, publicLocation } from "../locations/model";
import { checkoutItems, replaces, taxes, taxScheme } from "../orders/model";
import { CURRENCIES } from "../price-lists/constants";
import { t, uuid, UUID_PATTERN } from "../shared";
import { country, shippingRate } from "../stores/model";

export const cartQuery = t.Union([
  t.ObjectClosed({
    locale: localeCode,
    delivery: t.Optional(t.Literal("HOME")),
    country: t.Optional(country),
  }),
  t.ObjectClosed({
    locale: localeCode,
    delivery: t.Literal("PICKUP", {
      description: "Price the cart as collected at locationId, for free.",
    }),
    locationId: t.String({
      format: "uuid",
      pattern: UUID_PATTERN,
      description:
        "One of the pickupLocations of the cart. Only with delivery PICKUP, which needs it.",
    }),
  }),
]);
export type cartQuery = UnwrapSchema<typeof cartQuery>;

export const quoteBody = t.ObjectClosed({
  items: checkoutItems,
  discountCode: t.Optional(discountCode),
  replaces: t.Optional(replaces),
});
export type quoteBody = UnwrapSchema<typeof quoteBody>;

export const LineIssue = t.Union([
  t.Literal("UNAVAILABLE"),
  t.Literal("INSUFFICIENT_STOCK"),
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
  surcharge: t.Integer(),
});
export type LineIssue = UnwrapSchema<typeof LineIssue>;

export const promotion = t.ObjectClosed(
  {
    discountId: uuid,
    name: t.String(),
    kind: discountKind,
    code: t.Nullable(t.String()),
    status: promotionStatus,
    amount: t.Integer({
      description:
        "Cents this promotion takes off the items and the order; the applied ones add up to discountAmount.",
    }),
    shippingAmount: t.Integer({
      description: "Cents of shipping this promotion saves.",
    }),
    missingQuantity: t.Nullable(t.Integer({ minimum: 0 })),
    missingAmount: t.Nullable(t.Integer({ minimum: 0 })),
  },
  {
    description:
      "A promotion the cart reaches: applied, almost (missingQuantity more items or missingAmount more cents of eligible items unlock it), unavailable (its gift is out of stock for now) or outranked (another promotion gives more and they do not stack). A promotion whose gift this store does not sell is left out.",
  },
);

const pickupLocation = t.ObjectClosed({
  ...t.Omit(publicLocation, ["pickup", "address"]).properties,
  address,
  instructions: pickup.properties.instructions,
  times: t.ArrayUnbounded(t.Date(), {
    description:
      "When the customer can collect an order placed now, every quarter of an hour of the first day possible, from the opening hours, the exceptions and the time the location needs. Show them in hours.timeZone and send one back as delivery.at. Empty while the location is closed for the seven days to come: nothing can be collected there.",
  }),
  available: t.Boolean({
    description:
      "false when this location lacks the stock of the whole cart: it cannot be collected there.",
  }),
});

export const cart = t.ObjectClosed({
  lines: t.ArrayUnbounded(
    t.ObjectClosed({
      id: t.Null({
        description:
          "Always null: the server keeps no cart, so a line has no id. Find a line by variantId and selections.",
      }),
      variantId: uuid,
      giftOf: t.Nullable(
        t.String({
          format: "uuid",
          description:
            "The promotion that adds this line to the cart as a gift; null for a line the customer added. Never send a gift line back in items: it follows its promotion.",
        }),
      ),
      selections: t.ArrayUnbounded(pickedChoice),
      contents: t.ArrayUnbounded(
        t.ObjectClosed({
          optionId: uuid,
          variantId: t.Nullable(uuid),
          name: t.String(),
          variantName: t.Nullable(t.String()),
          quantity: t.Integer({ minimum: 1 }),
          chosen: t.Boolean({
            description: "Picked by the customer in a choice slot.",
          }),
        }),
        {
          description:
            "Everything one pack holds, fixed items and choices, in slot order; empty for a single product.",
        },
      ),
      productId: uuid,
      productName: t.String(),
      productSlug: t.Nullable(
        t.String({
          description:
            "The page of the product or pack, in the requested locale; null when it has no text there.",
        }),
      ),
      productImage: t.Nullable(t.String()),
      variantName: t.Nullable(t.String()),
      variantSku: t.Nullable(t.String()),
      unitPrice: t.Integer(),
      quantity: t.Integer(),
      totalPrice: t.Integer(),
      discountAmount: t.Integer(),
      issue: t.Nullable(LineIssue),
      available: t.Nullable(t.Integer({ minimum: 0 })),
      perishable: t.Boolean({
        description:
          "true for what spoils quickly, such as a cooked dish: tell the customer before they pay that the law gives them no right to withdraw from it.",
      }),
      addedBy: t.Null({
        description:
          "Always null: the server keeps no cart to record who added a line.",
      }),
    }),
  ),
  discount: t.Nullable(
    t.ObjectClosed({
      code: t.String(),
      problem: t.Nullable(t.String()),
      missing: t.Nullable(t.Integer({ minimum: 0 })),
    }),
  ),
  promotions: t.ArrayUnbounded(promotion),
  currency: t.UnionEnum(CURRENCIES, {
    description:
      "The store's currency: every amount of the cart is in its smallest unit, such as cents.",
  }),
  subtotalAmount: t.Integer(),
  discountAmount: t.Integer(),
  shipping: t.Nullable(shippingRate, {
    description:
      "The country the cart is priced for and its rate before any free shipping; null when the store does not ship there. Without a country in the request: the one they connect from, then the cheapest.",
  }),
  shippingAmount: t.Integer(),
  pickupLocations: t.ArrayUnbounded(pickupLocation, {
    description:
      "Where the customer can collect the cart for free instead of having it shipped; empty when the store offers no pickup.",
  }),
  pickup: t.Nullable(pickupLocation, {
    description:
      "The one of pickupLocations the cart is priced and its stock checked for, with no shipping; null when it ships. Set without being asked for when the store ships nowhere.",
  }),
  taxScheme: t.Nullable(taxScheme, {
    description:
      "DOMESTIC: the total includes the French VAT of taxes. FRANCHISE: the merchant is VAT exempt, so show no VAT nor « TTC ». EXPORT: no French VAT, taxes may be due on arrival. A cart knows the country only: the address given at checkout decides, for example for a French overseas department, and never changes the total. Null while the merchant has not said who sells, or for a pickup whose VAT Rechop does not compute.",
  }),
  taxes,
  totalAmount: t.Integer(),
  blockedBy: t.Nullable(t.String()),
});
export type cart = UnwrapSchema<typeof cart>;
