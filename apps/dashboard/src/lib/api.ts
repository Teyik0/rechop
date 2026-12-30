import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { passkeyClient } from "@better-auth/passkey/client";
import { treaty } from "@elysia/eden";
import { apiFetch, PROXY_SECRET_HEADER } from "@rechop/server/client";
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

import { m } from "../paraglide/messages";
import { baseLocale, getLocale } from "../paraglide/runtime";
import { env } from "./env";
import { organizationHeaders, organizationIn } from "./links";
import { requestedOrganization } from "./organization-request";
import { isPlatformAdmin } from "./platform";

export const api = createIsomorphicFn()
  .server(() =>
    treaty<App>(env.API_URL, {
      fetcher: apiFetch(env.API_SOCKETS),
      headers: () => organizationHeaders(requestedOrganization()),
    }).use(furinSync),
  )
  .client(() =>
    treaty<App>(`${window.location.origin}/api`, {
      headers: () =>
        organizationHeaders(organizationIn(window.location.pathname)),
    }).use(furinSync),
  )();

const onRequest = ({ headers }: { headers: Headers }) => {
  if (getLocale() !== baseLocale) {
    headers.set("accept-language", getLocale());
  }
};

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
      fetchOptions: {
        customFetchImpl: apiFetch(env.API_SOCKETS),
        headers: { [PROXY_SECRET_HEADER]: env.PROXY_SECRET },
        onRequest,
      },
    }),
  )
  .client(() => createAuthClient({ plugins, fetchOptions: { onRequest } }))();

export type Organization = NonNullable<
  Awaited<ReturnType<typeof authClient.organization.list>>["data"]
>[number];

interface Entry {
  organizations: Organization[];
  session: typeof authClient.$Infer.Session;
}

export const organizationsOf = async (
  cookie: string,
): Promise<Entry | { elsewhere: string }> => {
  const fetchOptions = { headers: { cookie } };
  const [{ data: session }, { data: organizations }] = await Promise.all([
    authClient.getSession({
      query: { disableCookieCache: true },
      fetchOptions,
    }),
    authClient.organization.list({ fetchOptions }),
  ]);
  if (organizations?.length === 0) {
    return {
      elsewhere:
        session && isPlatformAdmin(session.user) ? "/platform" : "/welcome",
    };
  }
  return session && organizations
    ? { organizations, session }
    : { elsewhere: "/signin" };
};

export const landingPath = async () => {
  const { data, error } = await authClient.getSession({
    query: { disableCookieCache: true },
  });
  if (error || !data) {
    return { error: m.auth_check_failed() };
  }
  if (data.session.activeOrganizationId) {
    return { path: "/" };
  }
  return { path: isPlatformAdmin(data.user) ? "/platform" : "/welcome" };
};
