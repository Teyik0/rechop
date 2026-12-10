import { defaultKeyHasher } from "@better-auth/api-key";
import { db } from "@spice-world/server/lib/db";
import type { Mutation } from "@spice-world/server/lib/sync";
import {
  API_KEY_PREFIX,
  auth,
  isMcpAdmin,
} from "@spice-world/server/plugins/auth.plugin";
import { generateRandomString } from "better-auth/crypto";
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
  or,
  sql,
} from "drizzle-orm";
import type { SQLWrapper } from "drizzle-orm";

import {
  accountTable,
  apikeyTable,
  oauthAccessTokenTable,
  oauthClientTable,
  oauthConsentTable,
  oauthRefreshTokenTable,
  passkeyTable,
  sessionTable,
  userTable,
} from "../../../drizzle/schema";
import { DAY } from "./constants";
import {
  ApiKeyNotFound,
  AppNotFound,
  McpAdminRequired,
  SessionNotFound,
  UserNotFound,
} from "./errors";
import { activity, listColumns, paidStats, sortKeys } from "./helpers/listing";
import {
  banned,
  counted,
  hasOrders,
  joinedRecently,
  listConditions,
} from "./helpers/queries";
import type * as UserModel from "./model";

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

  async revokeSession(mutation: Mutation, userId: string, id: string) {
    return await mutation(async (tx) => {
      const [session] = await tx
        .delete(sessionTable)
        .where(and(eq(sessionTable.id, id), eq(sessionTable.userId, userId)))
        .returning({ id: sessionTable.id });
      return session ?? new SessionNotFound();
    });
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

  async revokeApp(mutation: Mutation, userId: string, clientId: string) {
    return await mutation(async (tx) => {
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

  async createApiKey(
    userId: string,
    { name, scopes, expiresInDays }: UserModel.apiKeyCreate,
  ) {
    const [user] = await db
      .select()
      .from(userTable)
      .where(eq(userTable.id, userId));
    if (!(user && isMcpAdmin(user))) {
      return new McpAdminRequired();
    }
    const granted: UserModel.apiKeyScope[] = scopes.includes("mcp:write")
      ? ["mcp:read", "mcp:write"]
      : ["mcp:read"];
    const { id, key, expiresAt } = await auth.api.createApiKey({
      body: {
        name,
        userId: user.id,
        expiresIn: expiresInDays * DAY,
        permissions: {
          mcp: granted.map((scope) => scope.replace("mcp:", "")),
        },
      },
    });
    return { id, key, scopes: granted, expiresAt };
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
