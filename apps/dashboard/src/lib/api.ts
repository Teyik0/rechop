import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { passkeyClient } from "@better-auth/passkey/client";
import { treaty } from "@elysia/eden";
import type { App } from "@rechop/server/index";
import type { auth } from "@rechop/server/plugins/auth.plugin";
import { createIsomorphicFn } from "@teyik0/furin";
import { furinSync } from "@teyik0/furin/client";
import { createAuthClient } from "better-auth/client";
import {
  adminClient,
  emailOTPClient,
  inferAdditionalFields,
  lastLoginMethodClient,
  magicLinkClient,
  organizationClient,
  twoFactorClient,
} from "better-auth/client/plugins";

import { env } from "./env";

const headers = { "x-cache-bypass": "1" };

export const api = createIsomorphicFn()
  .server(() => {
    const fetchOptions: BunFetchRequestInit | undefined = env.API_SOCKET
      ? { unix: env.API_SOCKET }
      : undefined;
    return treaty<App>(env.API_URL, {
      headers,
      ...(fetchOptions ? { fetch: fetchOptions } : {}),
    }).use(furinSync);
  })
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
  organizationClient(),
  inferAdditionalFields<typeof auth>(),
];

export const authClient = createIsomorphicFn()
  .server(() =>
    createAuthClient({
      baseURL: env.API_URL,
      plugins,
      ...(env.API_SOCKET
        ? {
            fetchOptions: {
              customFetchImpl: (
                input: string | URL | Request,
                init?: RequestInit,
              ) => fetch(input, { ...init, unix: env.API_SOCKET }),
            },
          }
        : {}),
    }),
  )
  .client(() => createAuthClient({ plugins }))();

export const requireMember = async () => {
  const { data, error } = await authClient.getSession({
    query: { disableCookieCache: true },
  });
  if (error) {
    return "We couldn’t check your account. Try again.";
  }
  if (data?.session.activeOrganizationId) {
    return;
  }
  await authClient.signOut();
  return "This account is not a member of any organization.";
};
