import { PLATFORM } from "@rechop/emails/src/_components/brand";
import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import { env } from "@rechop/server/lib/env";
import { usedOf } from "@rechop/server/lib/rate-limit";
import { isLiveKey } from "@rechop/server/lib/stripe-key";
import { log } from "evlog";

import { sendInvitation } from "../organizations/helpers/invitation-email";
import { pendingInvitations } from "../organizations/helpers/invitations";
import { teamMembers } from "../organizations/helpers/members";
import { PLANS } from "../subscriptions/constants";
import { MerchantNotFound, UserNotFound } from "./errors";
import { merchantStores, readMerchants } from "./helpers/merchants";
import { tellOwners } from "./helpers/team-notice";
import {
  cancelInvitation,
  changeRole,
  invite,
  removeMember,
} from "./helpers/teams";
import { tellTwoFactorReset } from "./helpers/two-factor-notice";
import {
  block,
  resetTwoFactor,
  signOutEverywhere,
  unblock,
} from "./helpers/user-access";
import {
  invitationsTo,
  joinableBy,
  ownedBy,
  readUsers,
  rechopEmails,
} from "./helpers/users";
import type * as PlatformModel from "./model";

export const platformService = {
  async merchants() {
    const rows = await readMerchants();
    return rows.map(({ merchant }) => merchant);
  },

  async merchant(
    id: string,
  ): Promise<PlatformModel.merchantSheet | MerchantNotFound> {
    const [found] = await readMerchants(id);
    if (!found) {
      return new MerchantNotFound();
    }
    const [stores, members, admins, invitations, assistant] = await Promise.all(
      [
        withTenant(id, merchantStores, SNAPSHOT),
        teamMembers(id),
        rechopEmails(),
        pendingInvitations(id),
        usedOf("chat:organization", id, PLANS[found.merchant.plan].messages),
      ],
    );
    const mode = isLiveKey(env.STRIPE_SECRET_KEY) ? "" : "test/";
    return {
      merchant: found.merchant,
      stores,
      members: members.map(
        ({ id: memberId, userId, name, email, role, ...member }) => ({
          id: memberId,
          userId,
          name,
          email,
          role,
          twoFactorEnabled: member.twoFactorEnabled,
          admin: admins.has(email),
        }),
      ),
      invitations: invitations.map((invitation) => ({
        ...invitation,
        admin: admins.has(invitation.email),
      })),
      assistant,
      stripeUrl:
        found.stripeAccountId &&
        `https://dashboard.stripe.com/${mode}connect/accounts/${found.stripeAccountId}`,
    };
  },

  async users() {
    const rows = await readUsers();
    return rows.map(({ user }) => user);
  },

  async user(id: string) {
    const [found] = await readUsers(id);
    if (!found) {
      return new UserNotFound();
    }
    const [owned, invitations, joinable] = await Promise.all([
      ownedBy(id),
      invitationsTo(found.user.email),
      joinableBy(found.user),
    ]);
    return { ...found, ...owned, invitations, joinable };
  },

  async signOut(action: Parameters<typeof signOutEverywhere>[0]) {
    const user = await signOutEverywhere(action);
    return user instanceof Error ? user : { id: user.id };
  },

  async resetTwoFactor(action: Parameters<typeof resetTwoFactor>[0]) {
    const user = await resetTwoFactor(action);
    return user instanceof Error
      ? user
      : { emailed: await tellTwoFactorReset(user) };
  },

  async block(action: Parameters<typeof block>[0]) {
    const user = await block(action);
    return user instanceof Error ? user : { id: user.id };
  },

  async unblock(action: Parameters<typeof unblock>[0]) {
    const user = await unblock(action);
    return user instanceof Error ? user : { id: user.id };
  },

  async invite(action: Parameters<typeof invite>[0]) {
    const invitation = await invite(action);
    if (invitation instanceof Error) {
      return invitation;
    }
    const [failure, ownersEmailed] = await Promise.all([
      sendInvitation({ ...invitation, inviter: PLATFORM }),
      tellOwners("invited", invitation),
    ]);
    if (failure) {
      log.error({
        action: "invitation_not_sent",
        invitationId: invitation.id,
        error: failure.message,
      });
    }
    return { id: invitation.id, emailed: !failure, ownersEmailed };
  },

  async cancelInvitation(action: Parameters<typeof cancelInvitation>[0]) {
    return await cancelInvitation(action);
  },

  async changeRole(action: Parameters<typeof changeRole>[0]) {
    const member = await changeRole(action);
    return member instanceof Error
      ? member
      : { ownersEmailed: await tellOwners("role", member) };
  },

  async removeMember(action: Parameters<typeof removeMember>[0]) {
    const member = await removeMember(action);
    return member instanceof Error
      ? member
      : { ownersEmailed: await tellOwners("removed", member) };
  },
};
