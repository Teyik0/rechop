import { db, SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import { and, asc, desc, eq, gt, isNull, like, sql } from "drizzle-orm";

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
  verificationTable,
} from "../../../drizzle/schema";
import { acceptedBy } from "../organizations/helpers/terms";
import { AUTHORIZATION_CODE } from "./constants";
import { AccountNotFound, AppNotFound, SessionNotFound } from "./errors";

export const accountService = {
  async export(userId: string) {
    const [[account], signInMethods, passkeys, sessions, apps, memberships] =
      await Promise.all([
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
          .select({
            name: passkeyTable.name,
            createdAt: passkeyTable.createdAt,
          })
          .from(passkeyTable)
          .where(eq(passkeyTable.userId, userId))
          .orderBy(asc(passkeyTable.createdAt)),
        accountService.sessions(userId),
        accountService.apps(userId),
        db
          .select({
            organizationId: memberTable.organizationId,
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
    const termsAccepted = await Promise.all(
      memberships.map(({ organizationId, name }) =>
        withTenant(
          organizationId,
          async (tx) =>
            (await acceptedBy(tx, userId)).map((accepted) => ({
              organization: name,
              ...accepted,
            })),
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
      teams: memberships.map(({ name, role, since }) => ({
        name,
        role,
        since,
      })),
      termsAccepted: termsAccepted.flat(),
      invitations,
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
      await tx
        .delete(verificationTable)
        .where(
          and(
            like(verificationTable.value, AUTHORIZATION_CODE),
            sql`strpos(${verificationTable.value}, ${`"userId":${JSON.stringify(userId)}`}) > 0`,
            sql`strpos(${verificationTable.value}, ${`"client_id":${JSON.stringify(clientId)}`}) > 0`,
          ),
        );
      return app;
    });
  },
};
