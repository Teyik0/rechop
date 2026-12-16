import { apiFetch, createApiClient } from "@rechop/server/client";
import { createIsomorphicFn } from "@teyik0/furin";

import { env } from "./env";

export const api = createIsomorphicFn()
  .server(() => createApiClient(env.API_URL, apiFetch(env.API_SOCKETS)))
  .client(() => createApiClient(`${window.location.origin}/api`))();
