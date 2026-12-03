import { treaty } from "@elysia/eden";

import type { App } from "./index";

/** Typed Eden client for apps that cannot share this package's Elysia version. */
export const createApiClient = (url: string) => treaty<App>(url);

export const PUBLIC_ORIGIN_HEADER = "x-public-origin";

export const apiProxy =
  (apiUrl: string) =>
  ({
    request,
    server,
  }: {
    request: Request;
    server?: { timeout: (request: Request, seconds: number) => void } | null;
  }) => {
    server?.timeout(request, 255);
    const { origin, pathname, search } = new URL(request.url);
    const path =
      pathname.startsWith("/api/") && !pathname.startsWith("/api/auth/")
        ? pathname.slice(4)
        : pathname;
    const proxied = new Request(`${apiUrl}${path}${search}`, request);
    proxied.headers.delete("host");
    proxied.headers.set(PUBLIC_ORIGIN_HEADER, origin);
    return fetch(proxied, { decompress: false, redirect: "manual" });
  };
