import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import { env } from "@rechop/server/lib/env";
import { usedOf } from "@rechop/server/lib/rate-limit";
import { isLiveKey } from "@rechop/server/lib/stripe-key";

import { teamMembers } from "../organizations/helpers/members";
import { MerchantNotFound, UserNotFound } from "./errors";
import { merchantStores, readMerchants } from "./helpers/merchants";
import { tellTwoFactorReset } from "./helpers/two-factor-notice";
import {
  block,
  resetTwoFactor,
  signOutEverywhere,
  unblock,
} from "./helpers/user-access";
import { onlyOwnerOf, readUsers } from "./helpers/users";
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
    const [stores, members, assistant] = await Promise.all([
      withTenant(id, merchantStores, SNAPSHOT),
      teamMembers(id),
      usedOf("chat:organization", id),
    ]);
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
        }),
      ),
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
    const [[found], organizations] = await Promise.all([
      readUsers(id),
      onlyOwnerOf(id),
    ]);
    return found
      ? { ...found, onlyOwnerOf: organizations }
      : new UserNotFound();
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
};
