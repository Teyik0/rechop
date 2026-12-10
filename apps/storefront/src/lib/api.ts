import { createApiClient } from "@spice-world/server/client";
import { createIsomorphicFn } from "@teyik0/furin";
import { furinSync } from "@teyik0/furin/client";

import { env } from "./env";

export const api = createIsomorphicFn()
  .server(() => createApiClient(env.API_URL).use(furinSync))
  .client(() =>
    createApiClient(`${window.location.origin}/api`).use(furinSync),
  )();
