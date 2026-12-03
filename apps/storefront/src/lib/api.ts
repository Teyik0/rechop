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

const authOptions = {
  fetchOptions: { headers: { "accept-language": "fr" } },
  plugins: [emailOTPClient(), magicLinkClient(), twoFactorClient()],
};

export const authClient = createIsomorphicFn()
  .server(() => createAuthClient({ ...authOptions, baseURL: env.API_URL }))
  .client(() => createAuthClient(authOptions))();
