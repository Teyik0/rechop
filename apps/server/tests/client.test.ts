import { afterAll, describe, expect, test } from "bun:test";

import { apiProxy, PUBLIC_ORIGIN_HEADER } from "@spice-world/server/client";

const upstream = Bun.serve({
  port: 0,
  fetch: (request) =>
    Response.json({
      url: request.url,
      origin: request.headers.get(PUBLIC_ORIGIN_HEADER),
    }),
});
const proxy = apiProxy(upstream.url.origin);
const forward = async (url: string, headers?: Record<string, string>) =>
  await (await proxy({ request: new Request(url, { headers }) })).json();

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
});
