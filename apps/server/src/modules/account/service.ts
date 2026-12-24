import {
  customerTenants,
  db,
  SNAPSHOT,
  withTenant,
} from "@rechop/server/lib/db";
import { and, asc, desc, eq, gt, isNull } from "drizzle-orm";

import {
  accountTable,
  invitationTable,
  memberTable,
  oauthAccessTokenTable,
  oauthClientTable,
  oauthConsentTable,
  oauthRefreshTokenTable,
  organizationTable,
  passkeyTable,
  sessionTable,
  userTable,
} from "../../../drizzle/schema";
import { AccountNotFound, AppNotFound, SessionNotFound } from "./errors";
import { heldByMerchant, withdrawalsOf } from "./helpers/export";

export const accountService = {
  async export(userId: string) {
    const [
      [account],
      signInMethods,
      passkeys,
      sessions,
      apps,
      teams,
      organizationIds,
    ] = await Promise.all([
      db
        .select({
          id: userTable.id,
          name: userTable.name,
          email: userTable.email,
          emailVerified: userTable.emailVerified,
          image: userTable.image,
          twoFactorEnabled: userTable.twoFactorEnabled,
          lastLoginMethod: userTable.lastLoginMethod,
          createdAt: userTable.createdAt,
          updatedAt: userTable.updatedAt,
        })
        .from(userTable)
        .where(eq(userTable.id, userId)),
      db
        .select({
          provider: accountTable.providerId,
          accountId: accountTable.accountId,
          createdAt: accountTable.createdAt,
        })
        .from(accountTable)
        .where(eq(accountTable.userId, userId))
        .orderBy(asc(accountTable.createdAt)),
      db
        .select({ name: passkeyTable.name, createdAt: passkeyTable.createdAt })
        .from(passkeyTable)
        .where(eq(passkeyTable.userId, userId))
        .orderBy(asc(passkeyTable.createdAt)),
      accountService.sessions(userId),
      accountService.apps(userId),
      db
        .select({
          name: organizationTable.name,
          role: memberTable.role,
          since: memberTable.createdAt,
        })
        .from(memberTable)
        .innerJoin(
          organizationTable,
          eq(organizationTable.id, memberTable.organizationId),
        )
        .where(eq(memberTable.userId, userId))
        .orderBy(asc(memberTable.createdAt)),
      customerTenants(db, userId),
    ]);
    if (!account) {
      return new AccountNotFound();
    }
    const invitations = await db
      .select({
        name: organizationTable.name,
        role: invitationTable.role,
        status: invitationTable.status,
        createdAt: invitationTable.createdAt,
      })
      .from(invitationTable)
      .innerJoin(
        organizationTable,
        eq(organizationTable.id, invitationTable.organizationId),
      )
      .where(eq(invitationTable.email, account.email))
      .orderBy(asc(invitationTable.createdAt));
    const provenEmail = account.emailVerified ? account.email : undefined;
    const held = await Promise.all(
      organizationIds.map((organizationId) =>
        withTenant(
          organizationId,
          async (tx) => ({
            merchants: await heldByMerchant(tx, userId),
            withdrawals: await withdrawalsOf(tx, userId, provenEmail),
          }),
          SNAPSHOT,
        ),
      ),
    );
    return {
      exportedAt: new Date(),
      account,
      signInMethods,
      passkeys,
      sessions,
      apps,
      teams,
      invitations,
      merchants: held.flatMap(({ merchants }) => merchants),
      withdrawals: held.flatMap(({ withdrawals }) => withdrawals),
    };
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
