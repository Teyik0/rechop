import type { Tx } from "@rechop/server/lib/db";
import { catchConstraints, db } from "@rechop/server/lib/db";
import { hasAdminRole } from "@rechop/server/plugins/auth.plugin";
import { and, asc, eq, sql } from "drizzle-orm";
import { log } from "evlog";

import {
  invitationTable,
  memberTable,
  organizationTable,
  userTable,
} from "../../../../drizzle/schema";
import { DAY, INVITATION_DAYS } from "../../organizations/constants";
import { InvitationNotFound } from "../../organizations/errors";
import {
  AlreadyMember,
  LastOwner,
  MemberNotFound,
  MerchantNotFound,
  PlatformAdminProtected,
  PlatformAdminRequired,
  RoleUnchanged,
} from "../errors";
import type * as PlatformModel from "../model";
import { lockManagedUser } from "./user-access";

interface Action {
  adminId: string;
  organizationId: string;
}
type MemberAction = Action & PlatformModel.reasonBody & { userId: string };

const ownersOf = async (tx: Tx, organizationId: string) => {
  const owners = await tx
    .select({ email: userTable.email })
    .from(memberTable)
    .innerJoin(userTable, eq(userTable.id, memberTable.userId))
    .where(
      and(
        eq(memberTable.organizationId, organizationId),
        eq(memberTable.role, "owner"),
      ),
    )
    .orderBy(asc(memberTable.createdAt), asc(memberTable.id));
  return owners.map(({ email }) => email);
};

export const invite = ({
  adminId,
  email: typed,
  organizationId,
  reason,
  role,
}: Action & PlatformModel.invitationBody) =>
  catchConstraints(
    [PlatformAdminRequired],
    db.transaction(async (tx) => {
      const email = typed.toLowerCase();
      const [organization] = await tx
        .select({ name: organizationTable.name })
        .from(organizationTable)
        .where(eq(organizationTable.id, organizationId));
      if (!organization) {
        return new MerchantNotFound();
      }
      const [account] = await tx
        .select({ memberId: memberTable.id, role: userTable.role })
        .from(userTable)
        .leftJoin(
          memberTable,
          and(
            eq(memberTable.userId, userTable.id),
            eq(memberTable.organizationId, organizationId),
          ),
        )
        .where(eq(userTable.email, email));
      if (account && hasAdminRole(account)) {
        return new PlatformAdminProtected();
      }
      if (account?.memberId) {
        return new AlreadyMember();
      }
      const now = Date.now();
      const invitation = {
        id: crypto.randomUUID(),
        role,
        inviterId: adminId,
        fromPlatform: true,
        createdAt: new Date(now),
        expiresAt: new Date(now + INVITATION_DAYS * DAY * 1000),
      };
      await tx
        .insert(invitationTable)
        .values({ ...invitation, organizationId, email })
        .onConflictDoUpdate({
          target: [invitationTable.organizationId, invitationTable.email],
          targetWhere: sql`${invitationTable.status} = 'pending'`,
          set: invitation,
        });
      log.info({
        action: "member_invited",
        organizationId,
        invitationId: invitation.id,
        role,
        adminId,
        reason,
      });
      return {
        id: invitation.id,
        email,
        role,
        organization: organization.name,
        organizationId,
        owners: await ownersOf(tx, organizationId),
      };
    }),
  );

export const cancelInvitation = ({
  adminId,
  invitationId,
  organizationId,
}: Action & { invitationId: string }) =>
  db.transaction(async (tx) => {
    const [invitation] = await tx
      .select({ id: invitationTable.id, role: userTable.role })
      .from(invitationTable)
      .leftJoin(userTable, eq(userTable.email, invitationTable.email))
      .where(
        and(
          eq(invitationTable.id, invitationId),
          eq(invitationTable.organizationId, organizationId),
          eq(invitationTable.status, "pending"),
        ),
      )
      .for("update", { of: invitationTable });
    if (!invitation) {
      return new InvitationNotFound();
    }
    if (hasAdminRole(invitation)) {
      return new PlatformAdminProtected();
    }
    await tx
      .update(invitationTable)
      .set({ status: "canceled" })
      .where(eq(invitationTable.id, invitationId));
    log.info({
      action: "invitation_cancelled",
      organizationId,
      invitationId,
      adminId,
    });
    return { id: invitationId };
  });

const lockMember = async (
  tx: Tx,
  { organizationId, userId }: Pick<MemberAction, "organizationId" | "userId">,
) => {
  const user = await lockManagedUser(tx, userId);
  if (user instanceof Error) {
    return user;
  }
  const [member] = await tx
    .select({
      id: memberTable.id,
      role: memberTable.role,
      organization: organizationTable.name,
    })
    .from(memberTable)
    .innerJoin(
      organizationTable,
      eq(organizationTable.id, memberTable.organizationId),
    )
    .where(
      and(
        eq(memberTable.organizationId, organizationId),
        eq(memberTable.userId, userId),
      ),
    )
    .for("update", { of: memberTable });
  if (!member) {
    return new MemberNotFound();
  }
  return {
    ...member,
    email: user.email,
    organizationId,
    owners: await ownersOf(tx, organizationId),
  };
};

export const changeRole = ({
  role,
  ...action
}: MemberAction & PlatformModel.roleBody) =>
  catchConstraints(
    [LastOwner],
    db.transaction(async (tx) => {
      const member = await lockMember(tx, action);
      if (member instanceof Error) {
        return member;
      }
      if (member.role === role) {
        return new RoleUnchanged();
      }
      await tx
        .update(memberTable)
        .set({ role })
        .where(eq(memberTable.id, member.id));
      log.info({ action: "member_role_changed", role, ...action });
      return {
        ...member,
        role,
        owners:
          role === "owner" ? [...member.owners, member.email] : member.owners,
      };
    }),
  );

export const removeMember = (action: MemberAction) =>
  catchConstraints(
    [LastOwner],
    db.transaction(async (tx) => {
      const member = await lockMember(tx, action);
      if (member instanceof Error) {
        return member;
      }
      await tx.delete(memberTable).where(eq(memberTable.id, member.id));
      log.info({ action: "member_removed", role: member.role, ...action });
      return member;
    }),
  );
