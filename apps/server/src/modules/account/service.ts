import { db } from "@rechop/server/lib/db";
import { and, desc, eq, gt, isNull } from "drizzle-orm";

import {
  oauthAccessTokenTable,
  oauthClientTable,
  oauthConsentTable,
  oauthRefreshTokenTable,
  sessionTable,
} from "../../../drizzle/schema";
import { AppNotFound, SessionNotFound } from "./errors";

export const accountService = {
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
