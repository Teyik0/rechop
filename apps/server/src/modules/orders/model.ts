import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import { discountCode } from "../discounts/model";
import { localeCode } from "../locales/model";
import { skip, take, uuid } from "../shared";
import { MAX_QUANTITY } from "./constants";

export const OrderStatus = t.Union(
  [
    t.Literal("PENDING"),
    t.Literal("PAID"),
    t.Literal("FULFILLED"),
    t.Literal("CANCELLED"),
    t.Literal("REFUNDED"),
  ],
  { additionalProperties: false },
);
export type OrderStatus = UnwrapSchema<typeof OrderStatus>;

export const ShippingStatus = t.Union(
  [t.Literal("PENDING"), t.Literal("SHIPPED"), t.Literal("DELIVERED")],
  { additionalProperties: false },
);
export type ShippingStatus = UnwrapSchema<typeof ShippingStatus>;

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
  PAID: ["FULFILLED", "REFUNDED"],
  FULFILLED: ["REFUNDED"],
  CANCELLED: [],
  REFUNDED: [],
};

const addressLine = t.String({ minLength: 1, maxLength: 200 });

export const shippingAddress = t.Object(
  {
    name: addressLine,
    line1: addressLine,
    line2: t.Optional(addressLine),
    city: addressLine,
    postalCode: t.String({ pattern: "^\\d{5}$" }),
    country: t.Literal("FR"),
  },
  { additionalProperties: false },
);

export const checkoutItems = t.Refine(
  t.Array(
    t.Object(
      {
        variantId: uuid,
        quantity: t.Integer({ minimum: 1, maximum: MAX_QUANTITY }),
      },
      { additionalProperties: false },
    ),
    { minItems: 1, maxItems: 100 },
  ),
  (items) =>
    new Set(items.map(({ variantId }) => variantId)).size === items.length,
  () => "A variant can only appear once per checkout",
);

export const checkoutBody = t.Object(
  {
    items: checkoutItems,
    shippingAddress,
    addressConfirmed: t.Optional(t.Boolean()),
    discountCode: t.Optional(discountCode),
    locale: localeCode,
  },
  { additionalProperties: false },
);
export type checkoutBody = UnwrapSchema<typeof checkoutBody>;

export const getQuery = t.Object(
  {
    skip,
    take: take(25),
    status: t.Optional(
      t.Array(OrderStatus, { minItems: 1, uniqueItems: true }),
    ),
    shipping: t.Optional(
      t.Array(ShippingStatus, { minItems: 1, uniqueItems: true }),
    ),
    period: t.Optional(OrderPeriod),
    sortBy: t.Optional(
      t.Union([t.Literal("createdAt"), t.Literal("totalAmount")]),
    ),
    sortDir: t.Optional(t.Union([t.Literal("asc"), t.Literal("desc")])),
    userId: t.Optional(t.String({ minLength: 1 })),
    inventoryId: t.Optional(uuid),
    discountId: t.Optional(uuid),
    q: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
  },
  { additionalProperties: false },
);
export type getQuery = UnwrapSchema<typeof getQuery>;

export const facetsQuery = t.Pick(
  getQuery,
  ["q", "status", "shipping", "period", "userId", "inventoryId", "discountId"],
  { additionalProperties: false },
);
export type facetsQuery = UnwrapSchema<typeof facetsQuery>;

export const facets = t.Object(
  {
    status: t.Record(OrderStatus, t.Integer()),
    shipping: t.Record(ShippingStatus, t.Integer()),
    revenue: t.Integer(),
    previousRevenue: t.Integer(),
    paidOrders: t.Integer(),
    toFulfil: t.Integer(),
    oldestToFulfil: t.Nullable(t.Date()),
    toShip: t.Integer(),
    toShipInPeriod: t.Integer(),
    inTransit: t.Integer(),
  },
  { additionalProperties: false },
);
export type facets = UnwrapSchema<typeof facets>;

export const SHOP_TIME_ZONE = "Europe/Paris";

export const revenueQuery = t.Object(
  { period: t.Union([t.Literal("7d"), t.Literal("30d"), t.Literal("90d")]) },
  { additionalProperties: false },
);
export type revenueQuery = UnwrapSchema<typeof revenueQuery>;

export const REVENUE_DAYS: Record<revenueQuery["period"], number> = {
  "7d": 7,
  "30d": 30,
  "90d": 90,
};

export const revenue = t.Object(
  {
    days: t.Array(
      t.Object(
        {
          date: t.Date(),
          revenue: t.Integer(),
          orders: t.Integer(),
        },
        { additionalProperties: false },
      ),
    ),
    previousRevenue: t.Integer(),
  },
  { additionalProperties: false },
);
export type revenue = UnwrapSchema<typeof revenue>;

export const updateStatusBody = t.Object(
  {
    status: t.Union([
      t.Literal("FULFILLED"),
      t.Literal("CANCELLED"),
      t.Literal("REFUNDED"),
    ]),
  },
  { additionalProperties: false },
);
export type updateStatusBody = UnwrapSchema<typeof updateStatusBody>;

export const updateShippingBody = t.Union([
  t.Object(
    {
      shippingStatus: t.Literal("SHIPPED"),
      trackingNumber: t.String({ minLength: 1 }),
    },
    { additionalProperties: false },
  ),
  t.Object(
    { shippingStatus: t.Literal("DELIVERED") },
    { additionalProperties: false },
  ),
]);
export type updateShippingBody = UnwrapSchema<typeof updateShippingBody>;

export const orderResult = t.Object(
  {
    id: uuid,
    number: t.Integer(),
    status: OrderStatus,
    userId: t.String(),
    locale: t.String(),
    user: t.Object(
      {
        id: t.String(),
        name: t.String(),
        email: t.String(),
      },
      { additionalProperties: false },
    ),
    items: t.Array(
      t.Object(
        {
          id: uuid,
          orderId: uuid,
          productId: t.Nullable(uuid),
          productName: t.String(),
          productSlug: t.Nullable(t.String()),
          productImage: t.Nullable(t.String()),
          variantId: t.Nullable(uuid),
          variantName: t.Nullable(t.String()),
          variantSku: t.Nullable(t.String()),
          unitPrice: t.Integer(),
          quantity: t.Integer(),
          totalPrice: t.Integer(),
          discountAmount: t.Integer(),
          createdAt: t.Date(),
          updatedAt: t.Date(),
        },
        { additionalProperties: false },
      ),
    ),
    metadata: t.Unknown(),
    stripeSessionId: t.String(),
    stripePaymentIntentId: t.Nullable(t.String()),
    shippingAddress: t.Nullable(
      t.Object(
        {
          name: t.String(),
          line1: t.String(),
          line2: t.Optional(t.String()),
          city: t.String(),
          postalCode: t.String(),
          country: t.String(),
        },
        { additionalProperties: false },
      ),
    ),
    shippingAmount: t.Integer(),
    shippingStatus: ShippingStatus,
    subtotalAmount: t.Integer(),
    taxAmount: t.Integer(),
    totalAmount: t.Integer(),
    discountCodeId: t.Nullable(uuid),
    discountCode: t.Nullable(t.String()),
    discountAmount: t.Integer(),
    trackingNumber: t.Nullable(t.String()),
    expiresAt: t.Date(),
    createdAt: t.Date(),
    updatedAt: t.Date(),
    paidAt: t.Nullable(t.Date()),
    fulfilledAt: t.Nullable(t.Date()),
    shippedAt: t.Nullable(t.Date()),
    deliveredAt: t.Nullable(t.Date()),
    closedAt: t.Nullable(t.Date()),
  },
  { additionalProperties: false },
);
export type orderResult = UnwrapSchema<typeof orderResult>;

export const listResult = t.Array(orderResult);

export const checkoutResult = t.Object(
  { order: orderResult, checkoutUrl: t.Nullable(t.String()) },
  { additionalProperties: false },
);
