import { defaultKeyHasher } from "@better-auth/api-key";
import { db } from "@spice-world/server/lib/db";
import { API_KEY_PREFIX } from "@spice-world/server/plugins/auth.plugin";
import { generateRandomString } from "better-auth/crypto";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  ilike,
  inArray,
  isNull,
  max,
  not,
  or,
  sql,
  sum,
} from "drizzle-orm";
import type { SQL, SQLWrapper } from "drizzle-orm";
import type { SelectedFields } from "drizzle-orm/pg-core";

import {
  accountTable,
  apikeyTable,
  oauthAccessTokenTable,
  oauthClientTable,
  oauthConsentTable,
  oauthRefreshTokenTable,
  orderTable,
  passkeyTable,
  sessionTable,
  userTable,
} from "../../../drizzle/schema";
import { likePattern } from "../shared";
import {
  ApiKeyNotFound,
  AppNotFound,
  SessionNotFound,
  UserNotFound,
} from "./errors";
import type * as UserModel from "./model";

const banned = sql<boolean>`(coalesce(${userTable.banned}, false) and (${userTable.banExpires} is null or ${userTable.banExpires} > now()))`;

const paidOrders = <TSelection extends SelectedFields>(selection: TSelection) =>
  db
    .select(selection)
    .from(orderTable)
    .where(
      and(
        eq(orderTable.userId, userTable.id),
        inArray(orderTable.status, ["PAID", "FULFILLED"]),
      ),
    );

const listColumns = {
  id: userTable.id,
  name: userTable.name,
  email: userTable.email,
  emailVerified: userTable.emailVerified,
  image: userTable.image,
  role: userTable.role,
  banned,
  banReason: userTable.banReason,
  banExpires: userTable.banExpires,
  ordersCount: sql`${paidOrders({ value: count() })}`.mapWith(Number),
  totalSpent: sql<number>`coalesce(${paidOrders({ value: sum(orderTable.totalAmount) })}, 0)::int`,
  lastOrderAt: sql<Date | null>`${paidOrders({
    value: max(orderTable.createdAt),
  })}`.mapWith(orderTable.createdAt),
  lastActiveAt: sql<Date | null>`${db
    .select({ value: max(sessionTable.updatedAt) })
    .from(sessionTable)
    .where(eq(sessionTable.userId, userTable.id))}`.mapWith(
    sessionTable.updatedAt,
  ),
  createdAt: userTable.createdAt,
};

const paidStats = db
  .select({
    userId: orderTable.userId,
    ordersCount: count().as("ordersCount"),
    totalSpent: sum(orderTable.totalAmount).as("totalSpent"),
    lastOrderAt: max(orderTable.createdAt).as("lastOrderAt"),
  })
  .from(orderTable)
  .where(inArray(orderTable.status, ["PAID", "FULFILLED"]))
  .groupBy(orderTable.userId)
  .as("paidStats");

const activity = db
  .select({
    userId: sessionTable.userId,
    lastActiveAt: max(sessionTable.updatedAt).as("lastActiveAt"),
  })
  .from(sessionTable)
  .groupBy(sessionTable.userId)
  .as("activity");

const sortKeys = {
  createdAt: userTable.createdAt,
  name: userTable.name,
  ordersCount: sql`coalesce(${paidStats.ordersCount}, 0)`,
  totalSpent: sql`coalesce(${paidStats.totalSpent}, 0)`,
  lastOrderAt: paidStats.lastOrderAt,
  lastActiveAt: activity.lastActiveAt,
};

const hasOrders = inArray(
  userTable.id,
  db
    .select({ id: orderTable.userId })
    .from(orderTable)
    .where(inArray(orderTable.status, ["PAID", "FULFILLED"])),
);

const joinedRecently = gt(userTable.createdAt, sql`now() - interval '30 days'`);

const listConditions = ({
  search,
  filter,
  orders,
  joined,
}: Partial<UserModel.getQuery>) => {
  const pattern = search && likePattern(search);
  return {
    search: pattern
      ? or(ilike(userTable.name, pattern), ilike(userTable.email, pattern))
      : undefined,
    filter:
      filter && (filter === "banned" ? banned : eq(userTable.role, filter)),
    orders: orders && (orders === "with" ? hasOrders : not(hasOrders)),
    joined: joined && joinedRecently,
  };
};

const counted = (...where: (SQL | undefined)[]) =>
  sql<number>`(count(*) filter (where ${and(sql`true`, ...where)}))::int`;

export const userService = {
  async get({
    skip,
    take,
    sortBy = "createdAt",
    sortDir = "desc",
    ...filters
  }: UserModel.getQuery) {
    const direction = sortDir === "asc" ? asc : desc;
    const order = (key: SQLWrapper) => [
      sql`${direction(key)} nulls last`,
      direction(userTable.id),
    ];
    return await db
      .select(listColumns)
      .from(userTable)
      .where(
        inArray(
          userTable.id,
          db
            .select({ id: userTable.id })
            .from(userTable)
            .leftJoin(paidStats, eq(paidStats.userId, userTable.id))
            .leftJoin(activity, eq(activity.userId, userTable.id))
            .where(and(...Object.values(listConditions(filters))))
            .orderBy(...order(sortKeys[sortBy]))
            .offset(skip ?? 0)
            .limit(take ?? 25),
        ),
      )
      .orderBy(...order(listColumns[sortBy]));
  },

  async facets({ search, ...filters }: UserModel.facetsQuery) {
    const { filter, orders, joined } = listConditions(filters);
    const role = (value: UserModel.role) => eq(userTable.role, value);
    const [counts] = await db
      .select({
        all: counted(),
        user: counted(role("user")),
        admin: counted(role("admin")),
        banned: counted(banned),
        withOrders: counted(hasOrders),
        joinedLast30Days: counted(joinedRecently),
        filter: {
          all: counted(orders, joined),
          user: counted(role("user"), orders, joined),
          admin: counted(role("admin"), orders, joined),
          banned: counted(banned, orders, joined),
        },
        orders: {
          with: counted(hasOrders, filter, joined),
          without: counted(not(hasOrders), filter, joined),
        },
        joined: counted(joinedRecently, filter, orders),
      })
      .from(userTable)
      .where(listConditions({ search }).search);
    return counts as NonNullable<typeof counts>;
  },

  async getById({ id }: { id: string }) {
    const [user] = await db
      .select({
        ...listColumns,
        stripeCustomerId: userTable.stripeCustomerId,
        providers: sql<string[]>`array(${db
          .select({ providerId: accountTable.providerId })
          .from(accountTable)
          .where(eq(accountTable.userId, userTable.id))
          .orderBy(accountTable.providerId)})`,
        lastLoginMethod: userTable.lastLoginMethod,
        twoFactorEnabled: userTable.twoFactorEnabled,
        passkeys: sql`${db
          .select({ value: count() })
          .from(passkeyTable)
          .where(eq(passkeyTable.userId, userTable.id))}`.mapWith(Number),
        updatedAt: userTable.updatedAt,
      })
      .from(userTable)
      .where(eq(userTable.id, id));
    return user ?? new UserNotFound();
  },

  async sessions(userId: string) {
    return await db
      .select({
        id: sessionTable.id,
        ipAddress: sessionTable.ipAddress,
        userAgent: sessionTable.userAgent,
        updatedAt: sessionTable.updatedAt,
      })
      .from(sessionTable)
      .where(
        and(
          eq(sessionTable.userId, userId),
          gt(sessionTable.expiresAt, new Date()),
        ),
      )
      .orderBy(desc(sessionTable.updatedAt));
  },

  async revokeSession(userId: string, id: string) {
    const [session] = await db
      .delete(sessionTable)
      .where(and(eq(sessionTable.id, id), eq(sessionTable.userId, userId)))
      .returning({ id: sessionTable.id });
    return session ?? new SessionNotFound();
  },

  async apps(userId: string) {
    return await db
      .select({
        clientId: oauthConsentTable.clientId,
        name: oauthClientTable.name,
        scopes: oauthConsentTable.scopes,
        createdAt: oauthConsentTable.createdAt,
      })
      .from(oauthConsentTable)
      .innerJoin(
        oauthClientTable,
        eq(oauthClientTable.clientId, oauthConsentTable.clientId),
      )
      .where(eq(oauthConsentTable.userId, userId))
      .orderBy(desc(oauthConsentTable.createdAt));
  },

  async revokeApp(userId: string, clientId: string) {
    return await db.transaction(async (tx) => {
      const [app] = await tx
        .delete(oauthConsentTable)
        .where(
          and(
            eq(oauthConsentTable.userId, userId),
            eq(oauthConsentTable.clientId, clientId),
          ),
        )
        .returning({ clientId: oauthConsentTable.clientId });
      if (!app) {
        return new AppNotFound();
      }
      const revoked = new Date();
      await Promise.all(
        [oauthRefreshTokenTable, oauthAccessTokenTable].map((table) =>
          tx
            .update(table)
            .set({ revoked })
            .where(
              and(
                eq(table.userId, userId),
                eq(table.clientId, clientId),
                isNull(table.revoked),
              ),
            ),
        ),
      );
      return app;
    });
  },

  async rollApiKey(userId: string, id: string) {
    const key = `${API_KEY_PREFIX}${generateRandomString(64, "a-z", "A-Z")}`;
    const [rolled] = await db
      .update(apikeyTable)
      .set({
        key: await defaultKeyHasher(key),
        start: key.slice(0, 6),
        updatedAt: new Date(),
      })
      .where(
        and(
          eq(apikeyTable.id, id),
          eq(apikeyTable.referenceId, userId),
          or(
            isNull(apikeyTable.expiresAt),
            gt(apikeyTable.expiresAt, new Date()),
          ),
        ),
      )
      .returning({ id: apikeyTable.id });
    return rolled ? { id: rolled.id, key } : new ApiKeyNotFound();
  },
};
