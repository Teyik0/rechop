import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { passkeyClient } from "@better-auth/passkey/client";
import { apiFetch, PROXY_SECRET_HEADER } from "@rechop/server/client";
import { createIsomorphicFn } from "@teyik0/furin";
import { createAuthClient } from "better-auth/client";
import {
  emailOTPClient,
  magicLinkClient,
  twoFactorClient,
} from "better-auth/client/plugins";

import { m } from "../paraglide/messages";
import { getLocale } from "../paraglide/runtime";
import { env } from "./env";

const unavailable = () =>
  Response.json({ message: m.common_service_unavailable() }, { status: 503 });

const createAuthOptions = (
  callApi: typeof fetch = fetch,
  apiHeaders?: Record<string, string | undefined>,
) => ({
  fetchOptions: {
    headers: apiHeaders,
    onRequest: ({ headers }: { headers: Headers }) => {
      headers.set("accept-language", getLocale());
    },
    customFetchImpl: async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      try {
        const response = await callApi(input, init);
        return response.ok ||
          (response.status < 500 &&
            typeof (await response.clone().json()).message === "string")
          ? response
          : unavailable();
      } catch {
        return unavailable();
      }
    },
  },
  plugins: [
    emailOTPClient(),
    magicLinkClient(),
    oauthProviderClient(),
    passkeyClient(),
    twoFactorClient(),
  ],
});

export const authClient = createIsomorphicFn()
  .server(() =>
    createAuthClient({
      ...createAuthOptions(apiFetch(env.API_SOCKETS), {
        [PROXY_SECRET_HEADER]: env.PROXY_SECRET,
      }),
      baseURL: env.API_URL,
    }),
  )
  .client(() => createAuthClient(createAuthOptions()))();
