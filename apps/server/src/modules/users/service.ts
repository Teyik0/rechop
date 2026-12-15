import { db, SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import {
  and,
  asc,
  count,
  desc,
  eq,
  gt,
  inArray,
  isNull,
  not,
  sql,
} from "drizzle-orm";
import type { SQLWrapper } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  accountTable,
  oauthAccessTokenTable,
  oauthClientTable,
  oauthConsentTable,
  oauthRefreshTokenTable,
  passkeyTable,
  sessionTable,
  userTable,
} from "../../../drizzle/schema";
import {
  AppNotFound,
  SessionNotFound,
  SpentSortWithoutCurrency,
  UserNotFound,
} from "./errors";
import {
  activity,
  listColumns,
  paidStats,
  sortKeys,
  spentBy,
  spentIn,
} from "./helpers/listing";
import {
  banned,
  counted,
  hasOrders,
  joinedRecently,
  knownToMerchant,
  listConditions,
} from "./helpers/queries";
import type * as UserModel from "./model";

export const userService = {
  async get({
    organizationId,
    skip,
    take,
    sortBy = "createdAt",
    sortDir = "desc",
    currency,
    ...filters
  }: UserModel.getQuery & { organizationId: string }) {
    const direction = sortDir === "asc" ? asc : desc;
    const order = (key: SQLWrapper) => [
      sql`${direction(key)} nulls last`,
      direction(userTable.id),
    ];
    if (sortBy === "totalSpent") {
      if (!currency) {
        return new SpentSortWithoutCurrency();
      }
      const spent = spentIn(currency);
      return await withTenant(
        organizationId,
        async (tx) =>
          await tx
            .select(listColumns)
            .from(userTable)
            .where(
              inArray(
                userTable.id,
                new QueryBuilder()
                  .select({ id: userTable.id })
                  .from(userTable)
                  .leftJoin(spent, eq(spent.userId, userTable.id))
                  .where(
                    and(
                      knownToMerchant,
                      ...Object.values(listConditions(filters)),
                    ),
                  )
                  .orderBy(...order(sql`coalesce(${spent.amount}, 0)`))
                  .offset(skip ?? 0)
                  .limit(take ?? 25),
              ),
            )
            .orderBy(...order(spentBy(currency))),
        SNAPSHOT,
      );
    }
    return await withTenant(
      organizationId,
      async (tx) =>
        await tx
          .select(listColumns)
          .from(userTable)
          .where(
            inArray(
              userTable.id,
              new QueryBuilder()
                .select({ id: userTable.id })
                .from(userTable)
                .leftJoin(paidStats, eq(paidStats.userId, userTable.id))
                .leftJoin(activity, eq(activity.userId, userTable.id))
                .where(
                  and(
                    knownToMerchant,
                    ...Object.values(listConditions(filters)),
                  ),
                )
                .orderBy(...order(sortKeys[sortBy]))
                .offset(skip ?? 0)
                .limit(take ?? 25),
            ),
          )
          .orderBy(...order(listColumns[sortBy])),
      SNAPSHOT,
    );
  },

  async facets({
    organizationId,
    search,
    ...filters
  }: UserModel.facetsQuery & { organizationId: string }) {
    const { filter, orders, joined } = listConditions(filters);
    const role = (value: UserModel.role) => eq(userTable.role, value);
    const [counts] = await withTenant(
      organizationId,
      async (tx) =>
        await tx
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
          .where(and(knownToMerchant, listConditions({ search }).search)),
      SNAPSHOT,
    );
    return counts as NonNullable<typeof counts>;
  },

  async getById({
    id,
    organizationId,
  }: {
    id: string;
    organizationId: string;
  }) {
    const [user] = await withTenant(
      organizationId,
      async (tx) =>
        await tx
          .select({
            ...listColumns,
            stripeCustomerId: userTable.stripeCustomerId,
            providers: sql<string[]>`array(${new QueryBuilder()
              .select({ providerId: accountTable.providerId })
              .from(accountTable)
              .where(eq(accountTable.userId, userTable.id))
              .orderBy(accountTable.providerId)})`,
            lastLoginMethod: userTable.lastLoginMethod,
            twoFactorEnabled: userTable.twoFactorEnabled,
            passkeys: sql`${new QueryBuilder()
              .select({ value: count() })
              .from(passkeyTable)
              .where(eq(passkeyTable.userId, userTable.id))}`.mapWith(Number),
            updatedAt: userTable.updatedAt,
          })
          .from(userTable)
          .where(and(eq(userTable.id, id), knownToMerchant)),
      SNAPSHOT,
    );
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
      await tx
        .update(oauthRefreshTokenTable)
        .set({ revoked })
        .where(
          and(
            eq(oauthRefreshTokenTable.userId, userId),
            eq(oauthRefreshTokenTable.clientId, clientId),
            isNull(oauthRefreshTokenTable.revoked),
          ),
        );
      await tx
        .update(oauthAccessTokenTable)
        .set({ revoked })
        .where(
          and(
            eq(oauthAccessTokenTable.userId, userId),
            eq(oauthAccessTokenTable.clientId, clientId),
            isNull(oauthAccessTokenTable.revoked),
          ),
        );
      return app;
    });
  },
};
