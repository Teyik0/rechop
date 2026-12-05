import { oauthProviderClient } from "@better-auth/oauth-provider/client";
import { passkeyClient } from "@better-auth/passkey/client";
import { createApiClient } from "@spice-world/server/client";
import { createIsomorphicFn } from "@teyik0/furin";
import { createAuthClient } from "better-auth/client";
import {
  emailOTPClient,
  magicLinkClient,
  twoFactorClient,
} from "better-auth/client/plugins";

import { env } from "./env";

export const api = createIsomorphicFn()
  .server(() => createApiClient(env.API_URL))
  .client(() => createApiClient(`${window.location.origin}/api`))();

const unavailable = () =>
  Response.json(
    { message: "Service indisponible. Réessayez dans un instant." },
    { status: 503 },
  );

const authOptions = {
  fetchOptions: {
    headers: { "accept-language": "fr" },
    customFetchImpl: async (
      input: string | URL | Request,
      init?: RequestInit,
    ) => {
      try {
        const response = await fetch(input, init);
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
};

export const authClient = createIsomorphicFn()
  .server(() => createAuthClient({ ...authOptions, baseURL: env.API_URL }))
  .client(() => createAuthClient(authOptions))();
