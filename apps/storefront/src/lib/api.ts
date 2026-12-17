import {
  apiFetch,
  createApiClient,
  PROXY_SECRET_HEADER,
  PUBLIC_ORIGIN_HEADER,
} from "@rechop/server/client";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { createIsomorphicFn } from "@teyik0/furin";

import { env } from "./env";

export const api = createIsomorphicFn()
  .server(() => createApiClient(env.API_URL, apiFetch(env.API_SOCKETS)))
  .client(() => createApiClient(`${window.location.origin}/api`))();

export const shopHeaders = createIsomorphicFn()
  .server((site: string) => ({
    [PUBLIC_ORIGIN_HEADER]: originOf(site),
    ...(env.PROXY_SECRET && { [PROXY_SECRET_HEADER]: env.PROXY_SECRET }),
  }))
  .client(() => ({}));
