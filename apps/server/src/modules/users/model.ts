import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import { skip, take } from "../shared";

export const role = t.Union([t.Literal("user"), t.Literal("admin")]);
export type role = UnwrapSchema<typeof role>;

export const getQuery = t.Object(
  {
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
    skip,
    take: take(25),
  },
  { additionalProperties: false },
);
export type getQuery = UnwrapSchema<typeof getQuery>;

export const facetsQuery = t.Pick(
  getQuery,
  ["search", "filter", "orders", "joined"],
  { additionalProperties: false },
);
export type facetsQuery = UnwrapSchema<typeof facetsQuery>;

export const facets = t.Object(
  {
    all: t.Integer(),
    user: t.Integer(),
    admin: t.Integer(),
    banned: t.Integer(),
    withOrders: t.Integer(),
    joinedLast30Days: t.Integer(),
    filter: t.Object(
      {
        all: t.Integer(),
        user: t.Integer(),
        admin: t.Integer(),
        banned: t.Integer(),
      },
      { additionalProperties: false },
    ),
    orders: t.Object(
      { with: t.Integer(), without: t.Integer() },
      { additionalProperties: false },
    ),
    joined: t.Integer(),
  },
  { additionalProperties: false },
);
export type facets = UnwrapSchema<typeof facets>;

export const userListItem = t.Object(
  {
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
    totalSpent: t.Integer(),
    lastOrderAt: t.Nullable(t.Date()),
    lastActiveAt: t.Nullable(t.Date()),
    createdAt: t.Date(),
  },
  { additionalProperties: false },
);
export type userListItem = UnwrapSchema<typeof userListItem>;

export const sessionItem = t.Object(
  {
    id: t.String(),
    ipAddress: t.Nullable(t.String()),
    userAgent: t.Nullable(t.String()),
    updatedAt: t.Date(),
  },
  { additionalProperties: false },
);
export type sessionItem = UnwrapSchema<typeof sessionItem>;

export const appItem = t.Object(
  {
    clientId: t.String(),
    name: t.Nullable(t.String()),
    scopes: t.Array(t.String()),
    createdAt: t.Date(),
  },
  { additionalProperties: false },
);
export type appItem = UnwrapSchema<typeof appItem>;

export const userResult = t.Object(
  {
    ...userListItem.properties,
    stripeCustomerId: t.Nullable(t.String()),
    providers: t.Array(t.String()),
    lastLoginMethod: t.Nullable(t.String()),
    twoFactorEnabled: t.Boolean(),
    passkeys: t.Integer(),
    updatedAt: t.Date(),
  },
  { additionalProperties: false },
);
export type userResult = UnwrapSchema<typeof userResult>;
