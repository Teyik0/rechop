import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import {
  apiFetch,
  apiProxy,
  MEMBER_CREDENTIALS,
  PROXY_SECRET_HEADER,
  PUBLIC_ORIGIN_HEADER,
  SHOPPER_IP_HEADER,
} from "@rechop/server/client";
import { shopperIp } from "@rechop/server/lib/shopper-ip";

const upstream = Bun.serve({
  port: 0,
  fetch: (request) =>
    Response.json({
      url: request.url,
      origin: request.headers.get(PUBLIC_ORIGIN_HEADER),
      shopper: request.headers.get(SHOPPER_IP_HEADER),
      secret: request.headers.get(PROXY_SECRET_HEADER),
      cookie: request.headers.get("cookie"),
      key: request.headers.get("x-api-key"),
      token: request.headers.get("authorization"),
    }),
});
const secret = crypto.randomUUID().repeat(2);
const proxy = apiProxy(upstream.url.origin);
const forward = async (
  url: string,
  headers?: Record<string, string>,
  through = proxy,
) => await (await through({ request: new Request(url, { headers }) })).json();

const directory = await mkdtemp(join(tmpdir(), "api-"));
const listen = (name: string) => {
  const unix = join(directory, `${name}.sock`);
  const server = Bun.serve({
    unix,
    fetch: async (request) =>
      Response.json({ name, body: await request.text() }),
  });
  return { unix, stop: () => server.stop(true) };
};

afterAll(async () => {
  await upstream.stop();
  await rm(directory, { recursive: true });
});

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

  test("names a shop by its https origin behind a TLS edge", async () => {
    expect(
      await forward("http://shop.example/api/auth/get-session"),
    ).toMatchObject({ origin: "https://shop.example" });
  });

  test("hands the API the shopper address only with the proxy secret", async () => {
    expect(
      await forward(
        "http://localhost:4172/api/stores/1/checkout",
        {
          "x-forwarded-for": "198.51.100.1, 203.0.113.7",
          "cf-connecting-ip": "203.0.113.7",
        },
        apiProxy(upstream.url.origin, secret, true),
      ),
    ).toMatchObject({ shopper: "203.0.113.7", secret });
  });

  test("vouches for the shop even when the shopper address is unknown", async () => {
    expect(
      await forward(
        "http://shop.example/api/auth/get-session",
        { [SHOPPER_IP_HEADER]: "198.51.100.1" },
        apiProxy(upstream.url.origin, secret, true),
      ),
    ).toMatchObject({ origin: "https://shop.example", secret, shopper: null });
  });

  test("forwards a customer's token from a store's site, never a cookie nor an API key of the dashboard", async () => {
    const sent = {
      authorization: "Bearer rcs_token",
      cookie: "better-auth.session_token=stolen",
      "x-api-key": "sw_key",
    };
    const url = "http://shop.example/api/stores/1/account";
    expect(
      await forward(
        url,
        sent,
        apiProxy(upstream.url.origin, secret, true, fetch, MEMBER_CREDENTIALS),
      ),
    ).toMatchObject({ cookie: null, key: null, token: sent.authorization });
    expect(await forward(url, sent)).toMatchObject({
      cookie: sent.cookie,
      key: sent["x-api-key"],
      token: sent.authorization,
    });
  });

  test("drops a shopper address the client sends itself", async () => {
    expect(
      await forward("http://localhost:4172/api/stores/1/checkout", {
        [SHOPPER_IP_HEADER]: "198.51.100.1",
        [PROXY_SECRET_HEADER]: secret,
      }),
    ).toMatchObject({ shopper: null, secret: null });
  });

  test("trusts a shopper address only under the secret, else keys on the caller", () => {
    const request = new Request("http://localhost:3001/stores/1/checkout", {
      headers: {
        "x-forwarded-for": "198.51.100.2",
        "cf-connecting-ip": "192.0.2.9",
        [SHOPPER_IP_HEADER]: "198.51.100.1",
        [PROXY_SECRET_HEADER]: secret,
      },
    });
    expect(shopperIp(request, null, secret, true)).toBe("198.51.100.1");
    expect(shopperIp(request, null, `${secret}x`, true)).toBe("192.0.2.9");
    expect(shopperIp(request, null, undefined, true)).toBe("192.0.2.9");
  });

  test("keys a direct connection on its socket, whatever address it sends", () => {
    const request = new Request("http://localhost:3001/stores/1/checkout", {
      headers: {
        "x-forwarded-for": "192.0.2.9",
        "cf-connecting-ip": "192.0.2.9",
      },
    });
    const socket = { requestIP: () => ({ address: "203.0.113.50" }) };
    expect(shopperIp(request, socket, undefined, false)).toBe("203.0.113.50");
  });
});

describe.concurrent("api sockets", () => {
  const upload = (body: string) =>
    new Request("http://localhost:3001/products", { method: "POST", body });

  test("shares the requests between the API processes", async () => {
    const processes = [listen("share-1"), listen("share-2")];
    const call = apiFetch(processes.map(({ unix }) => unix));
    const responses = await Promise.all(
      ["a", "b", "c", "d"].map((body) => call(upload(body))),
    );
    const names = await Promise.all(
      responses.map(
        async (response) => ((await response.json()) as { name: string }).name,
      ),
    );
    expect(names).toEqual(["share-1", "share-2", "share-1", "share-2"]);
  });

  test("sends the whole body to the other process when one is down", async () => {
    const [down, up] = [listen("failover-1"), listen("failover-2")];
    const call = apiFetch([down.unix, up.unix]);
    await down.stop();
    const body = "x".repeat(300_000);
    const answers = await Promise.all(
      [upload(body), upload(body)].map(async (request) =>
        (await call(request)).json(),
      ),
    );
    const answer = { name: "failover-2", body };
    expect(answers).toEqual([answer, answer]);
  });

  test("never sends again a request a process has received", async () => {
    const received: string[] = [];
    const sockets = ["cut-1", "cut-2"].map((name) => {
      const unix = join(directory, `${name}.sock`);
      Bun.listen({
        unix,
        socket: {
          data: (socket) => {
            received.push(name);
            socket.terminate();
          },
        },
      });
      return unix;
    });
    await expect(
      apiFetch(sockets)("http://localhost:3001/stores/1/checkout", {
        method: "POST",
        body: "{}",
      }),
    ).rejects.toThrow();
    expect(received).toEqual(["cut-1"]);
  });

  test("fails when every process is down", async () => {
    const call = apiFetch([join(directory, "none.sock")]);
    await expect(call("http://localhost:3001/")).rejects.toThrow();
  });
});
