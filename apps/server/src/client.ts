import { treaty } from "@elysia/eden";
import { furinSync } from "@teyik0/furin/client";

import type { App } from "./index";
import { originOf } from "./lib/hosts/origins";

/** Typed Eden client for apps that cannot share this package's Elysia version. */
export const createApiClient = (url: string, fetcher?: typeof fetch) =>
  treaty<App>(url, { fetcher }).use(furinSync);

const UNREACHABLE = new Set([
  "ConnectionRefused",
  "ECONNREFUSED",
  "ENOENT",
  "FailedToOpenSocket",
]);

const neverReached = (error: unknown) =>
  error instanceof Error &&
  "code" in error &&
  UNREACHABLE.has(String(error.code));

export const apiFetch = (sockets: readonly string[] = []): typeof fetch => {
  if (sockets.length === 0) {
    return fetch;
  }
  let next = 0;
  const send = async (
    input: Parameters<typeof fetch>[0],
    init: BunFetchRequestInit | undefined,
    [unix, ...others]: readonly string[],
  ): Promise<Response> => {
    const retried = others.length > 0;
    try {
      return await fetch(
        retried && input instanceof Request
          ? (input.clone() as Request)
          : input,
        { ...init, keepalive: false, unix },
      );
    } catch (error) {
      if (retried && neverReached(error)) {
        return await send(input, init, others);
      }
      throw error;
    }
  };
  const call = (
    input: Parameters<typeof fetch>[0],
    init?: BunFetchRequestInit,
  ) => {
    const first = next;
    next = (next + 1) % sockets.length;
    return send(input, init, [
      ...sockets.slice(first),
      ...sockets.slice(0, first),
    ]);
  };
  return Object.assign(call, { preconnect: fetch.preconnect });
};

export const EDGE_IP_HEADER = "cf-connecting-ip";
export const EDGE_COUNTRY_HEADER = "cf-ipcountry";
export const PUBLIC_ORIGIN_HEADER = "x-public-origin";
export const SHOPPER_IP_HEADER = "x-shopper-ip";
export const PROXY_SECRET_HEADER = "x-proxy-secret";

export interface IpServer {
  requestIP: (request: Request) => { address: string } | null;
}

export const callerIp = (
  request: Request,
  server: IpServer | null | undefined,
  behindEdge: boolean,
) =>
  (behindEdge ? request.headers.get(EDGE_IP_HEADER) : undefined) ||
  server?.requestIP(request)?.address;

export const MEMBER_CREDENTIALS = ["cookie", "x-api-key"] as const;

export const apiProxy =
  (
    apiUrl: string,
    proxySecret?: string,
    behindEdge = false,
    callApi: typeof fetch = fetch,
    neverForwarded: readonly string[] = [],
  ) =>
  ({
    request,
    server,
  }: {
    request: Request;
    server?:
      | (IpServer & { timeout: (request: Request, seconds: number) => void })
      | null;
  }) => {
    server?.timeout(request, 255);
    const { host, pathname, search } = new URL(request.url);
    const path =
      pathname.startsWith("/api/") && !pathname.startsWith("/api/auth/")
        ? pathname.slice(4)
        : pathname;
    const proxied = new Request(`${apiUrl}${path}${search}`, request);
    proxied.headers.delete("host");
    proxied.headers.delete(SHOPPER_IP_HEADER);
    proxied.headers.delete(PROXY_SECRET_HEADER);
    for (const name of neverForwarded) {
      proxied.headers.delete(name);
    }
    proxied.headers.set(PUBLIC_ORIGIN_HEADER, originOf(host));
    const ip = callerIp(request, server, behindEdge);
    if (proxySecret) {
      proxied.headers.set(PROXY_SECRET_HEADER, proxySecret);
      if (ip) {
        proxied.headers.set(SHOPPER_IP_HEADER, ip);
      }
    }
    return callApi(proxied, { decompress: false, redirect: "manual" });
  };
