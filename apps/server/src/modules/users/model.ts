import type { UnwrapSchema } from "elysia";

import { CURRENCIES } from "../price-lists/constants";
import { sales } from "../price-lists/model";
import { skip, t, take } from "../shared";

export const role = t.Union([t.Literal("user"), t.Literal("admin")]);
export type role = UnwrapSchema<typeof role>;

export const getQuery = t.ObjectClosed({
  search: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
  filter: t.Optional(t.Union([...role.anyOf, t.Literal("banned")])),
  orders: t.Optional(t.Union([t.Literal("with"), t.Literal("without")])),
  joined: t.Optional(t.Literal("30d")),
  sortBy: t.Optional(
    t.Union([
      t.Literal("createdAt"),
      t.Literal("lastActiveAt"),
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
        "Needed to sort by totalSpent: sorts by what each person spent in this currency.",
    }),
  ),
  skip,
  take: take(25),
});
export type getQuery = UnwrapSchema<typeof getQuery>;

export const facetsQuery = t.Pick(
  getQuery,
  ["search", "filter", "orders", "joined"],
  { additionalProperties: false },
);
export type facetsQuery = UnwrapSchema<typeof facetsQuery>;

export const facets = t.ObjectClosed({
  all: t.Integer(),
  user: t.Integer(),
  admin: t.Integer(),
  banned: t.Integer(),
  withOrders: t.Integer(),
  joinedLast30Days: t.Integer(),
  filter: t.ObjectClosed({
    all: t.Integer(),
    user: t.Integer(),
    admin: t.Integer(),
    banned: t.Integer(),
  }),
  orders: t.ObjectClosed({ with: t.Integer(), without: t.Integer() }),
  joined: t.Integer(),
});
export type facets = UnwrapSchema<typeof facets>;

export const userListItem = t.ObjectClosed({
  id: t.String(),
  name: t.String(),
  email: t.String(),
  emailVerified: t.Boolean(),
  image: t.Nullable(t.String()),
  role: t.String(),
  banned: t.Boolean(),
  banReason: t.Nullable(t.String()),
  banExpires: t.Nullable(t.Date()),
  ordersCount: t.Integer(),
  totalSpent: sales,
  lastOrderAt: t.Nullable(t.Date()),
  lastActiveAt: t.Nullable(t.Date()),
  createdAt: t.Date(),
});
export type userListItem = UnwrapSchema<typeof userListItem>;

export const sessionItem = t.ObjectClosed({
  id: t.String(),
  ipAddress: t.Nullable(t.String()),
  userAgent: t.Nullable(t.String()),
  updatedAt: t.Date(),
});
export type sessionItem = UnwrapSchema<typeof sessionItem>;

export const appItem = t.ObjectClosed({
  clientId: t.String(),
  name: t.Nullable(t.String()),
  scopes: t.ArrayUnbounded(t.String()),
  createdAt: t.Date(),
});
export type appItem = UnwrapSchema<typeof appItem>;

export const userResult = t.ObjectClosed({
  ...userListItem.properties,
  stripeCustomerId: t.Nullable(t.String()),
  providers: t.ArrayUnbounded(t.String()),
  lastLoginMethod: t.Nullable(t.String()),
  twoFactorEnabled: t.Boolean(),
  passkeys: t.Integer(),
  updatedAt: t.Date(),
});
export type userResult = UnwrapSchema<typeof userResult>;
