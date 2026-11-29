import { createApiClient } from "@spice-world/server/client";
import { createIsomorphicFn } from "@teyik0/furin";

import { env } from "./env";

export const api = createIsomorphicFn()
  .server(() => createApiClient(env.API_URL))
  .client(() => createApiClient(`${window.location.origin}/api`))();
