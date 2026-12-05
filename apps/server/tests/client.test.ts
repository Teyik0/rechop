import { afterAll, describe, expect, test } from "bun:test";

import {
  apiProxy,
  PROXY_SECRET_HEADER,
  PUBLIC_ORIGIN_HEADER,
  SHOPPER_IP_HEADER,
} from "@spice-world/server/client";
import { shopperIp } from "@spice-world/server/lib/shopper-ip";

const upstream = Bun.serve({
  port: 0,
  fetch: (request) =>
    Response.json({
      url: request.url,
      origin: request.headers.get(PUBLIC_ORIGIN_HEADER),
      ip: shopperIp(request.headers, secret) ?? null,
      sent: request.headers.get(SHOPPER_IP_HEADER),
    }),
});
const secret = crypto.randomUUID().repeat(2);
const proxy = apiProxy(upstream.url.origin);
const forward = async (
  url: string,
  headers?: Record<string, string>,
  through = proxy,
) => await (await through({ request: new Request(url, { headers }) })).json();

afterAll(() => upstream.stop());

describe.concurrent("api proxy", () => {
  test("strips the /api prefix from API routes", async () => {
    expect(
      await forward("http://localhost:4172/api/products?take=1"),
    ).toMatchObject({ url: `${upstream.url.origin}/products?take=1` });
  });

  test("keeps the /api prefix on auth routes", async () => {
    expect(
      await forward("http://localhost:4172/api/auth/get-session"),
    ).toMatchObject({ url: `${upstream.url.origin}/api/auth/get-session` });
  });

  test("tells the API the site the request came from, whatever the client sends", async () => {
    expect(
      await forward("http://localhost:4172/api/auth/get-session", {
        [PUBLIC_ORIGIN_HEADER]: "https://evil.example",
      }),
    ).toMatchObject({ origin: "http://localhost:4172" });
  });

  test("hands the API the shopper address only with the proxy secret", async () => {
    expect(
      await forward(
        "http://localhost:4172/api/orders/checkout",
        { "x-forwarded-for": "203.0.113.7, 10.0.0.1" },
        apiProxy(upstream.url.origin, secret),
      ),
    ).toMatchObject({ ip: "203.0.113.7" });
  });

  test("drops a shopper address the client sends itself", async () => {
    expect(
      await forward("http://localhost:4172/api/orders/checkout", {
        [SHOPPER_IP_HEADER]: "198.51.100.1",
        [PROXY_SECRET_HEADER]: secret,
      }),
    ).toMatchObject({ ip: null, sent: null });
  });

  test("trusts a shopper address only under the configured secret", () => {
    const headers = new Headers({
      [SHOPPER_IP_HEADER]: "198.51.100.1",
      [PROXY_SECRET_HEADER]: secret,
    });
    expect(shopperIp(headers, secret)).toBe("198.51.100.1");
    expect(shopperIp(headers, `${secret}x`)).toBeUndefined();
    expect(shopperIp(headers, undefined)).toBeUndefined();
  });
});
