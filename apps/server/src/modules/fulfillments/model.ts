import type { UnwrapSchema } from "elysia";

import { skip, t, take, TAKE_MAX, uuid } from "../shared";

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

const content = t.ObjectClosed({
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
export type content = UnwrapSchema<typeof content>;

const parcel = {
  id: uuid,
  status: FulfillmentStatus,
  location: t.Nullable(t.ObjectClosed({ id: uuid, name: t.String() }), {
    description:
      "Where the parcel is prepared and leaves from; null for a customer reading their own order.",
  }),
  trackingNumber: t.Nullable(t.String()),
  items: t.ArrayUnbounded(content, {
    description:
      "What the parcel holds, by order line. A pack is one entry while the parcel holds it whole, otherwise the items of the pack it holds.",
  }),
  preparedAt: t.Nullable(t.Date()),
  shippedAt: t.Nullable(t.Date()),
  deliveredAt: t.Nullable(t.Date()),
  createdAt: t.Date(),
  updatedAt: t.Date(),
};

export const orderFulfillment = t.ObjectClosed(parcel);
export type orderFulfillment = UnwrapSchema<typeof orderFulfillment>;

export const shipping = t.Nullable(ShippingStatus, {
  description:
    "How far a paid order is, read from its least advanced parcel: PENDING while one is still to prepare, PREPARED, SHIPPED, then DELIVERED once all are. Null for an order that is not PAID.",
});

export const fulfillmentResult = t.ObjectClosed({
  ...parcel,
  number: t.Integer({
    description: "Which parcel of its order this is, from 1 to parcels.",
  }),
  parcels: t.Integer({ description: "How many parcels the order has." }),
  order: t.ObjectClosed({
    id: uuid,
    storeId: uuid,
    number: t.Integer(),
    shipping,
    paidAt: t.Nullable(t.Date()),
    shipTo: t.Nullable(
      t.ObjectClosed({
        name: t.String(),
        city: t.String(),
        postalCode: t.String(),
        country: t.String(),
      }),
    ),
  }),
});
export type fulfillmentResult = UnwrapSchema<typeof fulfillmentResult>;

export const listResult = t.Array(fulfillmentResult, { maxItems: TAKE_MAX });

export const getQuery = t.ObjectClosed({
  skip,
  take: take(25),
  locationId: t.Optional(uuid),
  storeId: t.Optional(uuid),
  status: t.Optional(
    t.Array(FulfillmentStatus, {
      minItems: 1,
      maxItems: FulfillmentStatus.anyOf.length,
      uniqueItems: true,
    }),
  ),
  sortDir: t.Optional(t.Union([t.Literal("asc"), t.Literal("desc")])),
  q: t.Optional(
    t.String({
      minLength: 1,
      maxLength: 100,
      description:
        "An order number, or a part of the customer's name or email.",
    }),
  ),
});
export type getQuery = UnwrapSchema<typeof getQuery>;

export const facetsQuery = t.Pick(getQuery, ["locationId", "storeId", "q"], {
  additionalProperties: false,
});
export type facetsQuery = UnwrapSchema<typeof facetsQuery>;

export const facets = t.ObjectClosed({
  status: t.Record(FulfillmentStatus, t.Integer()),
  oldestToPrepare: t.Nullable(t.Date(), {
    description: "When the order waiting the longest was paid.",
  }),
});
export type facets = UnwrapSchema<typeof facets>;

export const patchBody = t.Union([
  t.ObjectClosed({ status: t.Literal("PREPARED") }),
  t.ObjectClosed({
    status: t.Literal("SHIPPED"),
    trackingNumber: t.String({ minLength: 1, maxLength: 100 }),
  }),
  t.ObjectClosed({ status: t.Literal("DELIVERED") }),
]);
export type patchBody = UnwrapSchema<typeof patchBody>;
