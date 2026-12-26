import type { UnwrapSchema } from "elysia";

import { recipient, relayChoice, relayPlace } from "../carriers/model";
import { discountCode } from "../discounts/model";
import { localeCode } from "../locales/model";
import { BUYER_DATA } from "../mcp/constants";
import { CURRENCIES, MAX_PRICE } from "../price-lists/constants";
import { currency, sales } from "../price-lists/model";
import { TAX_RATES } from "../products/constants";
import { skip, t, take, TAKE_MAX, uuid, UUID_PATTERN } from "../shared";
import { postalCodePattern } from "../stores/constants";
import { country } from "../stores/model";
import { withdrawalResult } from "../withdrawals/model";
import {
  MAX_CHECKOUT_ITEMS,
  MAX_CHOICE_QUANTITY,
  MAX_CHOICES,
  MAX_QUANTITY,
  SHIP_WITHIN_DAYS,
  TAX_SCHEMES,
} from "./constants";

export const OrderStatus = t.Union(
  [
    t.Literal("PENDING"),
    t.Literal("PAID"),
    t.Literal("CANCELLED"),
    t.Literal("REFUNDED"),
  ],
  { additionalProperties: false },
);
export type OrderStatus = UnwrapSchema<typeof OrderStatus>;

export const ShippingStatus = t.Union(
  [
    t.Literal("PENDING"),
    t.Literal("PREPARED"),
    t.Literal("SHIPPED"),
    t.Literal("DELIVERED"),
  ],
  { additionalProperties: false },
);
export type ShippingStatus = UnwrapSchema<typeof ShippingStatus>;

export const FulfillmentStatus = t.Union(
  [...ShippingStatus.anyOf, t.Literal("CANCELLED")],
  { additionalProperties: false },
);
export type FulfillmentStatus = UnwrapSchema<typeof FulfillmentStatus>;

export const DeliveryMethod = t.Union(
  [t.Literal("HOME"), t.Literal("PICKUP"), t.Literal("RELAY")],
  { additionalProperties: false },
);
export type DeliveryMethod = UnwrapSchema<typeof DeliveryMethod>;

export const taxScheme = t.UnionEnum(TAX_SCHEMES, {
  description:
    "DOMESTIC: French VAT is included in the prices, for France and the rest of the EU. FRANCHISE: the merchant is VAT exempt (article 293 B of the French tax code) and shows no VAT. EXPORT: shipped outside the VAT area of the EU, French overseas departments included, without French VAT: the merchant keeps the proof of export.",
});
export type taxScheme = UnwrapSchema<typeof taxScheme>;

export const taxes = t.ArrayUnbounded(
  t.ObjectClosed({
    taxRate: t.UnionEnum(TAX_RATES),
    netAmount: t.Integer(),
    taxAmount: t.Integer(),
  }),
  {
    description:
      "The VAT included in totalAmount, one entry per rate in hundredths of a percent (550 = 5.5 %), lowest first: discounts are taken off, and shipping is spread over the rates by what each costs without VAT. The net and tax amounts add up to totalAmount. Empty unless taxScheme is DOMESTIC.",
  },
);
export type taxes = UnwrapSchema<typeof taxes>;

export const OrderPeriod = t.Union([
  t.Literal("1d"),
  t.Literal("7d"),
  t.Literal("30d"),
  t.Literal("90d"),
  t.Literal("365d"),
]);
export type OrderPeriod = UnwrapSchema<typeof OrderPeriod>;

export const NEXT_STATUSES: Record<OrderStatus, OrderStatus[]> = {
  PENDING: ["CANCELLED"],
  PAID: ["REFUNDED"],
  CANCELLED: [],
  REFUNDED: [],
};

const addressLine = t.String({ minLength: 1, maxLength: 200 });

const address = t.ObjectClosed({
  name: addressLine,
  line1: addressLine,
  line2: t.Optional(addressLine),
  city: addressLine,
  postalCode: t.String({
    maxLength: 16,
    description:
      "Five digits in France; empty only for a country without postal codes, such as AE or HK.",
  }),
  region: t.Optional(addressLine),
  country,
});

export const shippingAddress = t.Refine(
  address,
  ({ country: to, postalCode }) =>
    new RegExp(postalCodePattern(to), "u").test(postalCode),
  ({ country: to }) => `This postal code is not one of ${to}.`,
);
export type shippingAddress = UnwrapSchema<typeof shippingAddress>;

export const choice = t.ObjectClosed({
  optionId: uuid,
  variantId: t.Optional(uuid),
  quantity: t.Integer({ minimum: 1, maximum: MAX_CHOICE_QUANTITY }),
});
export type choice = UnwrapSchema<typeof choice>;

export const choices = t.Array(choice, {
  minItems: 1,
  maxItems: MAX_CHOICES,
  description:
    "Only for a pack with choices: for each slot with several options or a collection, the options picked and how many of each, summing to the slot quantity. variantId is the picked variant, sent for a collection option and only for it. Each option and variant at most once.",
});

export const cartItem = t.ObjectClosed({
  variantId: uuid,
  quantity: t.Integer({ minimum: 1, maximum: MAX_QUANTITY }),
  selections: t.Optional(choices),
});
export type cartItem = UnwrapSchema<typeof cartItem>;

const picked = ({ optionId, variantId }: choice) =>
  `${optionId}:${variantId ?? "-"}`;

export const itemKey = ({ variantId, selections = [] }: cartItem) =>
  [
    variantId,
    ...selections.map((one) => `${picked(one)}:${one.quantity}`).toSorted(),
  ].join(",");

export const distinctChoices = ({ selections = [] }: cartItem) =>
  new Set(selections.map(picked)).size === selections.length;

export const checkoutItems = t.Refine(
  t.Array(cartItem, {
    minItems: 1,
    maxItems: MAX_CHECKOUT_ITEMS,
    description: "Each variant and choice set at most once.",
  }),
  (items) =>
    items.every(distinctChoices) &&
    new Set(items.map(itemKey)).size === items.length,
  () => "An item can only appear once per checkout, and a choice once per item",
);

export const deliveryChoice = t.Union(
  [
    t.ObjectClosed({ method: t.Literal("HOME"), address: shippingAddress }),
    t.ObjectClosed({
      method: t.Literal("PICKUP"),
      locationId: t.String({
        format: "uuid",
        pattern: UUID_PATTERN,
        description: "One of the pickupLocations of the cart.",
      }),
      at: t.Date({
        description:
          "When the customer comes: one of the times of this location in the cart, sent back as is. Any other returns PICKUP_TIME_GONE with the times still possible.",
      }),
    }),
    t.ObjectClosed({
      method: t.Literal("RELAY"),
      point: relayChoice,
      recipient,
    }),
  ],
  {
    description:
      "HOME ships the order to address. PICKUP lets the customer collect it, for free, at locationId, at the time they chose. RELAY ships it to a Mondial Relay or Chronopost point, at the relay price of the cart.",
  },
);
export type deliveryChoice = UnwrapSchema<typeof deliveryChoice>;

const buyerEmail = t.String({
  format: "email",
  pattern: "\\.[^.@]{2,}$",
  maxLength: 254,
});

export const replaces = t.String({
  format: "uuid",
  pattern: UUID_PATTERN,
  description:
    "order.id of the customer's earlier order, never paid, which this one replaces: its stock and its discount code count as free. Once that order was itself replaced, the one that replaced it is: sending the same id again after a lost answer is safe. An unknown id is ignored.",
});

export const guest = t.ObjectClosed(
  {
    email: buyerEmail,
    name: t.String({ minLength: 1, maxLength: 200, pattern: "\\S" }),
    items: checkoutItems,
    discountCode: t.Optional(discountCode),
    replaces: t.Optional(replaces),
  },
  {
    description:
      "Who buys and what, for a customer without an account: always sent from a merchant's own site. Without it, the order is the cart of the signed-in account, on a storefront Rechop serves.",
  },
);
export type guest = UnwrapSchema<typeof guest>;

const pageUrl = (description: string) =>
  t.String({
    minLength: 1,
    maxLength: 2048,
    description: `${description} A full https address on a domain Rechop serves for this store, or on a site proven for it; http://localhost while you build.`,
  });

export const checkoutBody = t.ObjectClosed({
  guest: t.Optional(guest),
  returnUrl: pageUrl(
    "Where Stripe sends the customer once they paid, with session_id added to it: that page calls /checkout/return.",
  ),
  cancelUrl: pageUrl(
    "Where Stripe sends the customer who gives up paying, such as the cart.",
  ),
  withdrawalUrl: pageUrl(
    "The page where the customer can withdraw from the order. The confirmation email and its attachments link to it, with order, the number of the order, added to it.",
  ),
  termsId: t.String({
    format: "uuid",
    pattern: UUID_PATTERN,
    description:
      "The terms of sale the customer accepted: terms.id, as the store's legal texts give it in this language. Send it only once the customer said they accept them. Other terms return TERMS_CHANGED with the current ones.",
  }),
  delivery: t.Optional(deliveryChoice),
  addressConfirmed: t.Optional(
    t.Boolean({
      description:
        "true once the customer confirmed an address refused with ADDRESS_UNCONFIRMED.",
    }),
  ),
  expected: t.Optional(
    t.ObjectClosed(
      {
        total: t.Integer({ minimum: 0, maximum: MAX_PRICE }),
        currency,
        maxDays: t.Optional(t.Integer({ minimum: 1 })),
      },
      {
        description:
          "What the customer saw: the total, in the smallest unit of its currency, that currency, and the longest delivery (shipping.maxDays), all as the cart returned them. A different total or currency, or a longer delivery, returns PRICE_CHANGED.",
      },
    ),
  ),
});
export type checkoutBody = UnwrapSchema<typeof checkoutBody>;

const pickupAt = t.Nullable(
  t.Date({
    description:
      "When the order can be collected: the time the customer chose, or the next one possible when they paid too late for it. Null on an order shipped.",
  }),
);

export const returnBody = t.ObjectClosed({
  sessionId: t.String({
    minLength: 1,
    maxLength: 255,
    description:
      "The Stripe Checkout session of the order, from session_id in the address Stripe sends the customer back to.",
  }),
});
export type returnBody = UnwrapSchema<typeof returnBody>;

export const returnResult = t.ObjectClosed({
  orderId: t.String({
    format: "uuid",
    description:
      "The order, as the checkout returned it: a page that kept its cart empties it once this same order is PAID.",
  }),
  orderNumber: t.Integer({
    description: "The number of the order, which a withdrawal asks for.",
  }),
  status: t.Union(OrderStatus.anyOf, {
    description:
      "PAID once Stripe took the payment. PENDING: not paid, or Stripe did not answer yet.",
  }),
  deliveryMethod: DeliveryMethod,
  pickupAt,
  timeZone: t.Nullable(
    t.String({
      description:
        "The time zone of the pickup location, to show pickupAt in: Europe/Paris. Null on an order shipped.",
    }),
  ),
});

export const getQuery = t.ObjectClosed({
  skip,
  take: take(25),
  status: t.Optional(
    t.Array(OrderStatus, {
      minItems: 1,
      maxItems: OrderStatus.anyOf.length,
      uniqueItems: true,
    }),
  ),
  shipping: t.Optional(
    t.Array(ShippingStatus, {
      minItems: 1,
      maxItems: ShippingStatus.anyOf.length,
      uniqueItems: true,
      description:
        "Orders by their least advanced parcel, or the least advanced one that holds inventoryId when it is sent. With locationId, orders with any parcel at one of these steps there: one location can hold two parcels of an order once one was moved to it. Among PAID orders unless status is sent: with status PENDING, unpaid orders count as to prepare.",
    }),
  ),
  delivery: t.Optional(
    t.Array(DeliveryMethod, {
      minItems: 1,
      maxItems: DeliveryMethod.anyOf.length,
      uniqueItems: true,
      description:
        "HOME: orders shipped to an address. RELAY: orders shipped to a relay point. PICKUP: orders the customer collects at a location.",
    }),
  ),
  storeId: t.Optional(uuid),
  locationId: t.Optional(
    t.String({
      format: "uuid",
      description: "Orders with a parcel that leaves from this location.",
    }),
  ),
  period: t.Optional(OrderPeriod),
  sortBy: t.Optional(
    t.Union(
      [t.Literal("createdAt"), t.Literal("totalAmount"), t.Literal("due")],
      {
        description:
          "due: when the order is expected, its pickup time (pickupAt), or two days after it was paid for an order to ship. Ascending, the most urgent first.",
      },
    ),
  ),
  sortDir: t.Optional(t.Union([t.Literal("asc"), t.Literal("desc")])),
  customerId: t.Optional(
    t.String({
      format: "uuid",
      description: "Orders of one customer, by the id list_customers gives.",
    }),
  ),
  inventoryId: t.Optional(uuid),
  discountId: t.Optional(uuid),
  withdrawal: t.Optional(
    t.Literal("OPEN", {
      description:
        "Orders with a withdrawal to refund: neither refunded in full nor marked as handled.",
    }),
  ),
  q: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
});
export type getQuery = UnwrapSchema<typeof getQuery>;

export const facetsQuery = t.Pick(
  getQuery,
  [
    "q",
    "status",
    "shipping",
    "delivery",
    "period",
    "customerId",
    "storeId",
    "locationId",
    "inventoryId",
    "discountId",
    "withdrawal",
  ],
  { additionalProperties: false },
);
export type facetsQuery = UnwrapSchema<typeof facetsQuery>;

export const facets = t.ObjectClosed({
  status: t.Record(OrderStatus, t.Integer()),
  shipping: t.Record(ShippingStatus, t.Integer()),
  revenue: sales,
  previousRevenue: sales,
  paidOrders: t.Integer(),
  toPrepare: t.Integer(),
  oldestToPrepare: t.Nullable(t.Date()),
  lastToPrepare: t.Nullable(
    t.Date({
      description:
        "When the latest order of toPrepare arrived: paid or, with locationId, moved there since. A later one than before means a new order.",
    }),
  ),
  lateToPrepare: t.Integer({
    description: `The orders of toPrepare whose pickup time is past, or paid more than ${SHIP_WITHIN_DAYS} days ago when they ship.`,
  }),
  toShip: t.Integer(),
  toPickUp: t.Integer({
    description: "Paid orders ready and waiting for their customer.",
  }),
  prepared: t.Record(DeliveryMethod, t.Integer(), {
    description:
      "The PREPARED orders of shipping, split into those to ship (HOME and RELAY) and those to collect (PICKUP).",
  }),
  inTransit: t.Integer(),
  withdrawals: t.Integer({
    description:
      "Orders with a withdrawal to refund, whatever the status, the shipping and the period asked for.",
  }),
});
export type facets = UnwrapSchema<typeof facets>;

export const SHOP_TIME_ZONE = "Europe/Paris";

export const revenueQuery = t.ObjectClosed({
  period: t.Union([t.Literal("7d"), t.Literal("30d"), t.Literal("90d")]),
});
export type revenueQuery = UnwrapSchema<typeof revenueQuery>;

export const REVENUE_DAYS: Record<revenueQuery["period"], number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

export const revenue = t.ObjectClosed({
  currencies: t.ArrayUnbounded(
    t.ObjectClosed({
      currency,
      days: t.ArrayUnbounded(
        t.ObjectClosed({
          date: t.Date(),
          revenue: t.Integer(),
          orders: t.Integer(),
        }),
      ),
      previousRevenue: t.Integer(),
    }),
    {
      description:
        "One series per currency a store sells in or an order was paid in, largest first: amounts are in its smallest unit and never converted.",
    },
  ),
});
export type revenue = UnwrapSchema<typeof revenue>;

const yearSales = (year: string) =>
  t.Integer({ description: `Sales of ${year}, in euro cents without VAT.` });

export const euSales = t.ObjectClosed({
  thisYear: yearSales("the current calendar year"),
  lastYear: yearSales("the calendar year before"),
  alertAt: t.Integer({
    description: "From this amount in either year, prepare for the limit.",
  }),
  limit: t.Integer({
    description:
      "Above this amount in either year, the VAT of the customer's country is due, declared through the OSS desk: Rechop does not compute it.",
  }),
});
export type euSales = UnwrapSchema<typeof euSales>;

export const updateStatusBody = t.ObjectClosed({
  status: t.Union([t.Literal("CANCELLED"), t.Literal("REFUNDED")]),
});
export type updateStatusBody = UnwrapSchema<typeof updateStatusBody>;

export const fulfillmentParams = t.ObjectClosed({
  id: uuid,
  fulfillmentId: uuid,
});
export type fulfillmentParams = UnwrapSchema<typeof fulfillmentParams>;

export const fulfillmentStep = t.Union([
  t.ObjectClosed({ status: t.Literal("PREPARED") }),
  t.ObjectClosed({
    status: t.Literal("SHIPPED"),
    trackingNumber: t.String({ pattern: "\\S", maxLength: 100 }),
  }),
  t.ObjectClosed({ status: t.Literal("DELIVERED") }),
]);
export type fulfillmentStep = UnwrapSchema<typeof fulfillmentStep>;

export const moveBody = t.ObjectClosed({
  locationId: t.String({
    format: "uuid",
    pattern: UUID_PATTERN,
    description:
      "Where the parcel is prepared from now on: any location of the organization, even one the store does not sell from.",
  }),
  items: t.Optional(
    t.Array(uuid, {
      minItems: 1,
      maxItems: MAX_CHECKOUT_ITEMS * MAX_CHOICES,
      uniqueItems: true,
      description:
        "The orderItemId of the items to move, as the parcel lists them, each with all the parcel holds of it. Without it, the whole parcel moves.",
    }),
  ),
});
export type moveBody = UnwrapSchema<typeof moveBody>;

const parcelItem = t.ObjectClosed({
  orderItemId: uuid,
  productName: t.String(),
  variantName: t.Nullable(t.String()),
  variantSku: t.Nullable(t.String()),
  quantity: t.Nullable(
    t.Integer({
      description:
        "How many units of the order line the parcel holds; null when it holds only a part of what each unit is made of.",
    }),
  ),
});
export type parcelItem = UnwrapSchema<typeof parcelItem>;

const parcel = {
  id: uuid,
  status: FulfillmentStatus,
  trackingNumber: t.Nullable(t.String()),
  items: t.ArrayUnbounded(parcelItem, {
    description:
      "What the parcel holds, by order line. A pack is one entry while the parcel holds it whole, otherwise the items of the pack it holds.",
  }),
  preparedAt: t.Nullable(t.Date()),
  shippedAt: t.Nullable(t.Date()),
  deliveredAt: t.Nullable(t.Date()),
  createdAt: t.Date(),
  updatedAt: t.Date(),
};

const fulfillment = t.ObjectClosed({
  ...parcel,
  location: t.ObjectClosed(
    { id: uuid, name: t.String() },
    { description: "Where the parcel is prepared and leaves from." },
  ),
  notAlerted: t.Boolean({
    description:
      "true when the parcel is still to prepare, but the email telling its location was not sent, a minute after the payment or the move: send it again with send_order_emails, or tell the location. Always false when the location has no alertEmail.",
  }),
  notEmailed: t.Boolean({
    description:
      "true when the parcel shipped, or is ready to collect, but the email telling the customer was not sent: send it again with send_order_emails, or tell the customer at customer.email.",
  }),
});

const deliveryAddress = t.ObjectClosed({
  name: t.String(),
  line1: t.String(),
  line2: t.Optional(t.String()),
  city: t.String(),
  postalCode: t.String(),
  region: t.Optional(t.String()),
  country: t.String(),
});
export type deliveryAddress = UnwrapSchema<typeof deliveryAddress>;

const orderPickup = t.ObjectClosed({
  locationId: uuid,
  name: t.String(),
  address: t.Omit(deliveryAddress, ["name", "region"], {
    additionalProperties: false,
  }),
  instructions: t.Nullable(t.String()),
  readyMinutes: t.Integer({
    description:
      "Within how many minutes the location had an order ready when this one was placed.",
  }),
  timeZone: t.String({
    description: "The time zone of the location, to show pickupAt in.",
  }),
});
export type orderPickup = UnwrapSchema<typeof orderPickup>;

export const orderRelay = t.ObjectClosed({
  ...relayPlace.properties,
  recipient: t.Nullable(recipient, BUYER_DATA),
});
export type orderRelay = UnwrapSchema<typeof orderRelay>;

const orderLine = {
  id: uuid,
  orderId: uuid,
  productId: t.Nullable(uuid),
  productName: t.String(),
  productSlug: t.Nullable(t.String()),
  productImage: t.Nullable(t.String()),
  variantId: t.Nullable(uuid),
  variantName: t.Nullable(t.String()),
  variantSku: t.Nullable(t.String()),
  unitPrice: t.Integer({
    description:
      "0 on a pack's item that is not sold alone in the store: packaging, or a variant sold there only inside packs. allocatedAmount is its share of the pack's price.",
  }),
  quantity: t.Integer(),
  totalPrice: t.Integer(),
  discountAmount: t.Integer(),
  taxRate: t.Nullable(t.UnionEnum([0, ...TAX_RATES]), {
    description:
      "The VAT rate of this line when it was ordered, in hundredths of a percent; 0 without VAT. Null where the VAT is counted elsewhere: on the contents of a pack split by rate, or on the pack for the contents of one with a single rate.",
  }),
  createdAt: t.Date(),
  updatedAt: t.Date(),
};

const PARCELS =
  "The parcels of the order, the shipped ones first in the order they left, so the place of a shipped parcel in this list, the number its customer was emailed, never changes.";

const PREPARED_PARCELS = `${PARCELS} One per stock location at checkout; move_fulfillment can give a location a second one. The order leaves from the first location of its store's pool that holds all of it, otherwise from a few of them, and a line splits across parcels when no location still holds it whole once the other lines are served. Lines that track no stock join the first parcel. An order to collect is one parcel, at its pickup location.`;

export const orderResult = t.ObjectClosed({
  id: uuid,
  storeId: t.String({
    format: "uuid",
    description: "The store the order was placed in.",
  }),
  number: t.Integer({
    description: "The order's number, counted per store from 1001.",
  }),
  status: OrderStatus,
  locale: localeCode,
  currency: t.UnionEnum(CURRENCIES, {
    description:
      "The currency the order was paid in, its store's at checkout: every amount of the order is in its smallest unit, such as cents.",
  }),
  customer: t.ObjectClosed(
    {
      id: t.Nullable(uuid),
      name: t.String(),
      email: t.String(),
    },
    {
      ...BUYER_DATA,
      description:
        "Who ordered: name and email are those typed by the guest, or those of the account when the order was placed, kept if it changes or is deleted since. id is null for a guest until the order is paid, which opens their customer sheet.",
    },
  ),
  items: t.ArrayUnbounded(
    t.ObjectClosed({
      ...orderLine,
      giftOf: t.Nullable(
        t.String({
          format: "uuid",
          description:
            "The promotion that added this line as a gift; null for a line the customer bought.",
        }),
      ),
      perishable: t.Boolean({
        description:
          "true for what spoils quickly, such as a cooked dish: the law gives no right to withdraw from it. Copied from the product at checkout.",
      }),
      children: t.ArrayUnbounded(
        t.ObjectClosed({
          ...orderLine,
          allocatedAmount: t.Integer({
            description:
              "Share of the pack line's total price this content accounts for, in cents: the shares of a pack sum to its total. Its discountAmount is the same share of the pack line's discount.",
          }),
        }),
      ),
    }),
  ),
  termsId: t.Nullable(
    t.String({
      format: "uuid",
      description:
        "The terms of sale the customer accepted, a version that never changes. Null on an order placed before terms were asked for.",
    }),
  ),
  placedBy: t.Nullable(
    t.String({
      description:
        "The agent (its OAuth client id) that placed the order for the customer and sent termsId in their name; null when they ordered in the shop themselves. They paid it themselves either way.",
    }),
  ),
  maxDays: t.Nullable(
    t.Integer({
      description:
        "The longest delivery time announced to the customer, in calendar days from createdAt. Null on an order they collect (pickupAt says when it is ready) or placed before it was asked for.",
    }),
  ),
  pickupAt,
  stripeSessionId: t.String(),
  stripeAccountId: t.String({
    description:
      "The merchant's Stripe account that took the payment, where its refunds and disputes are: an older order can be on one since replaced.",
  }),
  stripePaymentIntentId: t.Nullable(t.String()),
  delivery: t.Union(
    [
      t.ObjectClosed({
        method: t.Literal("HOME"),
        address: t.Nullable(deliveryAddress, BUYER_DATA),
      }),
      t.ObjectClosed({
        method: t.Literal("PICKUP"),
        ...orderPickup.properties,
      }),
      t.ObjectClosed({
        method: t.Literal("RELAY"),
        ...orderRelay.properties,
      }),
    ],
    {
      description:
        "HOME: the order ships to address, null once its customer's data is erased. PICKUP: the customer collects it, for free, at this location, described as it was when they ordered. RELAY: the order ships to this relay point, where recipient collects it on proof of identity; recipient is null once its data is erased.",
    },
  ),
  shippingAmount: t.Integer(),
  shipping: t.Nullable(ShippingStatus, {
    description:
      "How far a paid order is, read from its least advanced parcel: PENDING while one is still to prepare, PREPARED, SHIPPED, then DELIVERED once all are. An order to collect is never SHIPPED: PREPARED means ready and waiting, DELIVERED collected. Null for an order that is not PAID.",
  }),
  fulfillments: t.ArrayUnbounded(fulfillment, {
    description: PREPARED_PARCELS,
  }),
  subtotalAmount: t.Integer(),
  taxScheme,
  taxAmount: t.Integer({
    description: "The VAT included in totalAmount, the sum of taxes.",
  }),
  taxes,
  totalAmount: t.Integer(),
  applicationFeeAmount: t.Integer({
    description:
      "Rechop's fee on this order, in its currency's smallest unit, taken by Stripe from the payment: it stays with Rechop when the order is refunded.",
  }),
  refundedAmount: t.Integer({
    description:
      "What the customer got back so far, copied from Stripe: less than totalAmount after a partial refund, which the merchant makes in their own Stripe Dashboard. Less than totalAmount on a REFUNDED order when a refund failed afterwards: the customer is still owed the rest.",
  }),
  disputed: t.Boolean({
    description:
      "true while the customer contests the payment with their bank: the merchant answers in their own Stripe Dashboard.",
  }),
  lostAmount: t.Integer({
    description:
      "What the merchant lost to the disputes the bank decided. An order whose whole payment came back, refunds and lost disputes together, is REFUNDED.",
  }),
  notEmailed: t.Boolean({
    description:
      "true when the email confirming this paid order is not sent yet, a minute after the payment: send it again with send_order_emails, or tell the customer at customer.email. Each parcel says the same of its own email.",
  }),
  withdrawals: t.ArrayUnbounded(withdrawalResult, {
    description:
      "The withdrawals its customer sent, oldest first: each declares that they give up the purchase, whole or in part, which the merchant then refunds.",
  }),
  discountCodeId: t.Nullable(uuid),
  discountCode: t.Nullable(t.String()),
  discountAmount: t.Integer(),
  discounts: t.ArrayUnbounded(
    t.ObjectClosed(
      {
        discountId: uuid,
        name: t.String(),
        amount: t.Integer(),
        shippingAmount: t.Integer(),
      },
      {
        description:
          "Every promotion the order was given, code or automatic: amount is the cents it took off the items and the order (they add up to discountAmount), shippingAmount the shipping it saved.",
      },
    ),
  ),
  expiresAt: t.Date(),
  createdAt: t.Date(),
  updatedAt: t.Date(),
  paidAt: t.Nullable(t.Date()),
  closedAt: t.Nullable(t.Date()),
});
export type orderResult = UnwrapSchema<typeof orderResult>;

export const listResult = t.Array(orderResult, { maxItems: TAKE_MAX });

export const shopperOrder = t.ObjectClosed({
  ...t.Omit(orderResult, [
    "applicationFeeAmount",
    "customer",
    "disputed",
    "lostAmount",
    "notEmailed",
    "stripeAccountId",
    "stripeSessionId",
    "stripePaymentIntentId",
    "withdrawals",
  ]).properties,
  withdrawnAt: t.Nullable(t.Date(), {
    description: "When the customer first withdrew from this order.",
  }),
  withdrawable: t.Boolean({
    description:
      "true while the customer can withdraw: the order is paid, it holds something that does not spoil quickly (perishable), and a parcel is not delivered yet or the last one was at most 14 days ago, until the next working day when the last one falls on a weekend or a French public holiday.",
  }),
  fulfillments: t.ArrayUnbounded(t.ObjectClosed(parcel), {
    description: PARCELS,
  }),
});
export type shopperOrder = UnwrapSchema<typeof shopperOrder>;

export const shopperQuery = t.ObjectClosed({
  skip,
  take: take(25),
  delivery: getQuery.properties.delivery,
  guest: t.Optional(
    t.Boolean({
      description:
        "false: only the orders placed while signed in. true: only those bought as a guest with the email of the account, by anyone who typed it: never take an address from one.",
    }),
  ),
});
export type shopperQuery = UnwrapSchema<typeof shopperQuery>;

export const shopperOrders = t.Array(shopperOrder, { maxItems: TAKE_MAX });

export const checkoutResult = t.ObjectClosed({
  order: shopperOrder,
  checkoutUrl: t.Nullable(
    t.String({
      description: "The Stripe page where the customer pays the order.",
    }),
  ),
});
