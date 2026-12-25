import type { Tx } from "@rechop/server/lib/db";
import { db } from "@rechop/server/lib/db";
import { and, eq, like, or } from "drizzle-orm";
import { log } from "evlog";

import {
  oauthAccessTokenTable,
  oauthConsentTable,
  oauthRefreshTokenTable,
  sessionTable,
  twoFactorTable,
  userTable,
  verificationTable,
} from "../../../../drizzle/schema";
import { TRUSTED_DEVICE } from "../../organizations/helpers/sign-ins";
import {
  PlatformAdminProtected,
  TwoFactorNotEnabled,
  UserNotFound,
} from "../errors";
import type * as PlatformModel from "../model";
import { readUsers } from "./users";

interface Action {
  adminId: string;
  reason?: string;
  userId: string;
}

export const lockManagedUser = async (tx: Tx, userId: string) => {
  await tx
    .select({ id: userTable.id })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .for("update");
  const [found] = await readUsers(userId, tx);
  if (!found) {
    return new UserNotFound();
  }
  return found.user.admin ? new PlatformAdminProtected() : found.user;
};

const closeEveryAccess = async (tx: Tx, userId: string) => {
  await tx
    .delete(oauthAccessTokenTable)
    .where(eq(oauthAccessTokenTable.userId, userId));
  await tx
    .delete(oauthRefreshTokenTable)
    .where(eq(oauthRefreshTokenTable.userId, userId));
  await tx
    .delete(oauthConsentTable)
    .where(eq(oauthConsentTable.userId, userId));
  await tx
    .delete(verificationTable)
    .where(
      and(
        eq(verificationTable.value, userId),
        or(
          like(verificationTable.identifier, "2fa-%"),
          like(verificationTable.identifier, `${TRUSTED_DEVICE}%`),
        ),
      ),
    );
  await tx.delete(sessionTable).where(eq(sessionTable.userId, userId));
};

const onManagedUser = async (
  action: string,
  { adminId, reason, userId }: Action,
  change: (
    tx: Tx,
    user: PlatformModel.user,
  ) => Promise<TwoFactorNotEnabled | undefined>,
) =>
  await db.transaction(async (tx) => {
    const user = await lockManagedUser(tx, userId);
    if (user instanceof Error) {
      return user;
    }
    const refusal = await change(tx, user);
    if (refusal) {
      return refusal;
    }
    log.info({ action, userId, adminId, reason });
    return user;
  });

export const signOutEverywhere = (action: Action) =>
  onManagedUser("user_signed_out", action, async (tx, { id }) => {
    await closeEveryAccess(tx, id);
  });

export const resetTwoFactor = (action: Action) =>
  onManagedUser("two_factor_reset", action, async (tx, user) => {
    if (!user.twoFactorEnabled) {
      return new TwoFactorNotEnabled();
    }
    await tx.delete(twoFactorTable).where(eq(twoFactorTable.userId, user.id));
    await tx
      .update(userTable)
      .set({ twoFactorEnabled: false })
      .where(eq(userTable.id, user.id));
    await closeEveryAccess(tx, user.id);
  });

export const block = (action: Required<Action>) =>
  onManagedUser("user_blocked", action, async (tx, { id }) => {
    await tx
      .update(userTable)
      .set({ banned: true, banReason: action.reason, banExpires: null })
      .where(eq(userTable.id, id));
    await closeEveryAccess(tx, id);
  });

export const unblock = (action: Action) =>
  onManagedUser("user_unblocked", action, async (tx, { id }) => {
    await tx
      .update(userTable)
      .set({ banned: false, banReason: null, banExpires: null })
      .where(eq(userTable.id, id));
  });
