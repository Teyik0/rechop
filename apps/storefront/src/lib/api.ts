import type { Problem, Rechop } from "@rechop/sdk";
import { createRechop } from "@rechop/sdk";
import {
  apiFetch,
  createApiClient,
  PROXY_SECRET_HEADER,
  PUBLIC_ORIGIN_HEADER,
} from "@rechop/server/client";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { createIsomorphicFn } from "@teyik0/furin";

import { env } from "./env";

const callApi = createIsomorphicFn()
  .server(() => apiFetch(env.API_SOCKETS))
  .client(() => fetch)();

export const api = createIsomorphicFn()
  .server(() => createApiClient(env.API_URL, callApi))
  .client(() => createApiClient(`${window.location.origin}/api`))();

export const shopHeaders = createIsomorphicFn()
  .server((site: string) => ({
    [PUBLIC_ORIGIN_HEADER]: originOf(site),
    ...(env.PROXY_SECRET && { [PROXY_SECRET_HEADER]: env.PROXY_SECRET }),
  }))
  .client(() => ({}));

const stores = new Map<string, Rechop>();

export const rechopOf = createIsomorphicFn()
  .server((storeId: string, site?: string) =>
    createRechop({
      storeId,
      apiUrl: env.API_URL,
      fetch: site
        ? Object.assign(
            (input: RequestInfo | URL, init?: RequestInit) => {
              const headers = new Headers(init?.headers);
              for (const [name, value] of Object.entries(shopHeaders(site))) {
                headers.set(name, value);
              }
              return callApi(input, { ...init, headers });
            },
            { preconnect: fetch.preconnect },
          )
        : callApi,
    }),
  )
  .client((storeId: string, _site?: string) => {
    const known = stores.get(storeId);
    if (known) {
      return known;
    }
    const made = createRechop({
      storeId,
      apiUrl: `${window.location.origin}/api`,
    });
    stores.set(storeId, made);
    return made;
  });

const UNREACHED = new Set(["NETWORK_ERROR", "UNEXPECTED_ANSWER"]);

export const pageError = (problem: Problem) => {
  const code = "code" in problem ? problem.code : problem.title;
  return problem.status >= 400 && !UNREACHED.has(code)
    ? new Response(problem.detail, { status: problem.status })
    : new Error(`${code}: ${problem.detail}`);
};
