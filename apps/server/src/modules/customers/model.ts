import type { UnwrapSchema } from "elysia";

import { BUYER_DATA } from "../mcp/constants";
import { CURRENCIES } from "../price-lists/constants";
import { sales } from "../price-lists/model";
import { skip, t, take, uuid } from "../shared";

export const getQuery = t.ObjectClosed({
  search: t.Optional(
    t.String({
      minLength: 1,
      maxLength: 100,
      description: "Part of the customer's name or email.",
    }),
  ),
  orders: t.Optional(
    t.Union([t.Literal("with"), t.Literal("without")], {
      description: "Customers with or without a paid order.",
    }),
  ),
  joined: t.Optional(
    t.Literal("30d", {
      description:
        "Customers whose first cart or order is less than 30 days old.",
    }),
  ),
  sortBy: t.Optional(
    t.Union([
      t.Literal("createdAt"),
      t.Literal("lastOrderAt"),
      t.Literal("totalSpent"),
      t.Literal("ordersCount"),
      t.Literal("name"),
    ]),
  ),
  sortDir: t.Optional(t.Union([t.Literal("asc"), t.Literal("desc")])),
  currency: t.Optional(
    t.UnionEnum(CURRENCIES, {
      description:
        "Needed to sort by totalSpent: sorts by what each customer spent in this currency.",
    }),
  ),
  skip,
  take: take(25),
});
export type getQuery = UnwrapSchema<typeof getQuery>;

export const facetsQuery = t.Pick(getQuery, ["search", "orders", "joined"], {
  additionalProperties: false,
});
export type facetsQuery = UnwrapSchema<typeof facetsQuery>;

export const facets = t.ObjectClosed({
  all: t.Integer({ description: "Customers matching search." }),
  orders: t.ObjectClosed({ with: t.Integer(), without: t.Integer() }),
  joined: t.Integer({
    description: "Customers of the last 30 days among the other filters.",
  }),
});
export type facets = UnwrapSchema<typeof facets>;

export const customerAccount = t.ObjectClosed(
  {
    since: t.Date({
      description:
        "When the customer first proved their email with a code or Google.",
    }),
    password: t.Boolean({ description: "They chose a password." }),
    google: t.Boolean({ description: "A Google account signs them in." }),
  },
  {
    ...BUYER_DATA,
    description:
      "The account the customer opened on the merchant's site, null for a guest who only paid. An emailed code always signs it in, whatever else it has.",
  },
);
export type customerAccount = UnwrapSchema<typeof customerAccount>;

export const customerResult = t.ObjectClosed({
  id: uuid,
  name: t.Nullable(t.String(), {
    ...BUYER_DATA,
    description:
      "Null for a guest, who bought without an account, and once the customer deleted theirs: only the guest still has an email.",
  }),
  email: t.Nullable(t.String(), BUYER_DATA),
  image: t.Nullable(t.String()),
  createdAt: t.Date({
    description: "When they first filled a cart or ordered from this merchant.",
  }),
  ordersCount: t.Integer({ description: "Their paid orders." }),
  totalSpent: sales,
  lastOrderAt: t.Nullable(t.Date()),
  account: t.Nullable(customerAccount),
  forgettable: t.Boolean({
    description:
      "An owner may forget this customer from the dashboard: they still have an email, and no Rechop account of their own, which they delete themselves.",
  }),
});
export type customerResult = UnwrapSchema<typeof customerResult>;

export const forgetBody = t.ObjectClosed({
  email: t.String({
    minLength: 1,
    maxLength: 254,
    description:
      "The customer's email, typed again by the owner: a different one forgets nothing (CUSTOMER_EMAIL_MISMATCH).",
  }),
});
export type forgetBody = UnwrapSchema<typeof forgetBody>;

export const forgotten = t.ObjectClosed({
  id: uuid,
  notified: t.Boolean({
    description:
      "The email telling the customer their data was erased was accepted for sending.",
  }),
});
export type forgotten = UnwrapSchema<typeof forgotten>;
