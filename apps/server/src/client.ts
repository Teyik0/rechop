import { treaty } from "@elysia/eden";
import { furinSync } from "@teyik0/furin/client";

import type { App } from "./index";

/** Typed Eden client for apps that cannot share this package's Elysia version. */
export const createApiClient = (
  url: string,
  fetchOptions?: BunFetchRequestInit,
) =>
  treaty<App>(url, fetchOptions ? { fetch: fetchOptions } : undefined).use(
    furinSync,
  );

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
  (behindEdge
    ? request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()
    : undefined) || server?.requestIP(request)?.address;

export const apiProxy =
  (apiUrl: string, proxySecret?: string, behindEdge = false, unix?: string) =>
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
    const { origin, pathname, search } = new URL(request.url);
    const path =
      pathname.startsWith("/api/") && !pathname.startsWith("/api/auth/")
        ? pathname.slice(4)
        : pathname;
    const proxied = new Request(`${apiUrl}${path}${search}`, request);
    proxied.headers.delete("host");
    proxied.headers.delete(SHOPPER_IP_HEADER);
    proxied.headers.delete(PROXY_SECRET_HEADER);
    proxied.headers.set(PUBLIC_ORIGIN_HEADER, origin);
    const ip = callerIp(request, server, behindEdge);
    if (proxySecret && ip) {
      proxied.headers.set(SHOPPER_IP_HEADER, ip);
      proxied.headers.set(PROXY_SECRET_HEADER, proxySecret);
    }
    return fetch(proxied, {
      decompress: false,
      redirect: "manual",
      ...(unix ? { unix } : {}),
    });
  };
