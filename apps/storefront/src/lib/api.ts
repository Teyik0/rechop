import { createApiClient } from "@rechop/server/client";
import { createIsomorphicFn } from "@teyik0/furin";

import { env } from "./env";

export const api = createIsomorphicFn()
  .server(() =>
    createApiClient(
      env.API_URL,
      env.API_SOCKET ? { unix: env.API_SOCKET } : undefined,
    ),
  )
  .client(() => createApiClient(`${window.location.origin}/api`))();
