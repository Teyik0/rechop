import { apiKeyClient } from "@better-auth/api-key/client";
import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { passkeyClient } from "@better-auth/passkey/client";
import { treaty } from "@elysia/eden";
import type { App } from "@spice-world/server/index";
import type { auth } from "@spice-world/server/plugins/auth.plugin";
import { createIsomorphicFn } from "@teyik0/furin";
import { furinSync } from "@teyik0/furin/client";
import { createAuthClient } from "better-auth/client";
import {
  adminClient,
  emailOTPClient,
  inferAdditionalFields,
  lastLoginMethodClient,
  magicLinkClient,
  twoFactorClient,
} from "better-auth/client/plugins";

import { env } from "./env";

const headers = { "x-cache-bypass": "1" };

export const api = createIsomorphicFn()
  .server(() => treaty<App>(env.API_URL, { headers }).use(furinSync))
  .client(() =>
    treaty<App>(`${window.location.origin}/api`, { headers }).use(furinSync),
  )();

const plugins = [
  adminClient(),
  twoFactorClient(),
  passkeyClient(),
  emailOTPClient(),
  magicLinkClient(),
  lastLoginMethodClient(),
  oauthProviderClient(),
  apiKeyClient(),
  inferAdditionalFields<typeof auth>(),
];

export const authClient = createIsomorphicFn()
  .server(() => createAuthClient({ baseURL: env.API_URL, plugins }))
  .client(() => createAuthClient({ plugins }))();

export const requireAdmin = async () => {
  const { data, error } = await authClient.getSession({
    query: { disableCookieCache: true },
  });
  if (error) {
    return "We couldn’t check your account. Try again.";
  }
  if (data?.user.role === "admin") {
    return;
  }
  await authClient.signOut();
  return "This account has no access to the back office.";
};
