import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

export const role = t.Union([t.Literal("user"), t.Literal("admin")]);
export type role = UnwrapSchema<typeof role>;

export const getQuery = t.Object(
  {
    search: t.Optional(t.String({ minLength: 1, maxLength: 100 })),
    filter: t.Optional(t.Union([...role.anyOf, t.Literal("banned")])),
    skip: t.Optional(t.Integer({ default: 0, minimum: 0, maximum: 100_000 })),
    take: t.Optional(t.Integer({ default: 25, minimum: 1, maximum: 100 })),
  },
  { additionalProperties: false },
);
export type getQuery = UnwrapSchema<typeof getQuery>;

export const facetsQuery = t.Pick(getQuery, ["search"], {
  additionalProperties: false,
});
export type facetsQuery = UnwrapSchema<typeof facetsQuery>;

export const facets = t.Object(
  {
    all: t.Integer(),
    user: t.Integer(),
    admin: t.Integer(),
    banned: t.Integer(),
    withOrders: t.Integer(),
    joinedLast30Days: t.Integer(),
  },
  { additionalProperties: false },
);
export type facets = UnwrapSchema<typeof facets>;

export const userListItem = t.Object(
  {
    id: t.String(),
    name: t.Nullable(t.String()),
    email: t.Nullable(t.String()),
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
