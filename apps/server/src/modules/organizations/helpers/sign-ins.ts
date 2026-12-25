import { db } from "@rechop/server/lib/db";
import { and, eq, ne } from "drizzle-orm";

import {
  accountTable,
  memberTable,
  passkeyTable,
  sessionTable,
  twoFactorTable,
  userTable,
  verificationTable,
} from "../../../../drizzle/schema";

export const hasUnconfirmedPassword = async (userId: string) => {
  const [passwords, teams] = await Promise.all([
    db.$count(
      accountTable,
      and(
        eq(accountTable.userId, userId),
        eq(accountTable.providerId, "credential"),
      ),
    ),
    db.$count(memberTable, eq(memberTable.userId, userId)),
  ]);
  return passwords > 0 && teams === 0;
};

const signInStillExists = (path: string, userId: string) => {
  if (path === "/sign-in/email") {
    return db.$count(
      accountTable,
      and(
        eq(accountTable.userId, userId),
        eq(accountTable.providerId, "credential"),
      ),
    );
  }
  if (path === "/passkey/verify-authentication") {
    return db.$count(passkeyTable, eq(passkeyTable.userId, userId));
  }
  if (path.startsWith("/two-factor/verify-")) {
    return db.$count(twoFactorTable, eq(twoFactorTable.userId, userId));
  }
  return 1;
};

const isBlocked = (userId: string) =>
  db.$count(
    userTable,
    and(eq(userTable.id, userId), eq(userTable.banned, true)),
  );

export const dropOutdatedSession = async (
  { id, userId }: { id: string; userId: string },
  path = "",
) => {
  const [exists, blocked] = await Promise.all([
    signInStillExists(path, userId),
    isBlocked(userId),
  ]);
  if (exists && !blocked) {
    return false;
  }
  await db.delete(sessionTable).where(eq(sessionTable.id, id));
  return true;
};

export const TRUSTED_DEVICE = "trust-device-";

export const dropOutdatedTrust = async (
  { identifier, value: userId }: { identifier: string; value: string },
  sessionId = "",
) => {
  if (!identifier.startsWith(TRUSTED_DEVICE)) {
    return;
  }
  await db.transaction(async (tx) => {
    await tx
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.id, userId))
      .for("key share");
    if (!(await tx.$count(sessionTable, eq(sessionTable.id, sessionId)))) {
      await tx
        .delete(verificationTable)
        .where(eq(verificationTable.identifier, identifier));
    }
  });
};

export const keepOnlySession = (userId: string, sessionId: string) =>
  db.transaction(async (tx) => {
    await tx
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.id, userId))
      .for("update");
    await tx.delete(accountTable).where(eq(accountTable.userId, userId));
    await tx.delete(passkeyTable).where(eq(passkeyTable.userId, userId));
    await tx.delete(twoFactorTable).where(eq(twoFactorTable.userId, userId));
    await tx
      .delete(sessionTable)
      .where(
        and(eq(sessionTable.userId, userId), ne(sessionTable.id, sessionId)),
      );
    await tx
      .update(userTable)
      .set({ twoFactorEnabled: false })
      .where(eq(userTable.id, userId));
  });
