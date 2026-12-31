import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { request as httpRequest } from "node:http";
import { tmpdir } from "node:os";

const folder = await mkdtemp(`${tmpdir()}/rechop-gateway-`);
const SOCKET_PATH = `${folder}/gateway.sock`;
const PREVIEWS_SOCKET = `${folder}/previews.sock`;
const PROXY_SECRET_FILE = `${folder}/production.secret`;
const SECRETS = `${folder}/secrets`;
const CALLS = 6;
const FORGED = {
  authorization: "Bearer stolen",
  cookie: "session=stolen",
  "x-api-key": "stolen",
  "x-proxy-secret": "guessed",
  "x-public-origin": "https://dashboard.rechop.test",
  "x-shopper-ip": "198.51.100.1",
};

interface Received {
  api: string;
  body: string;
  headers: Record<string, string>;
  path: string;
}

const serve = async (api: string) => {
  await mkdir(`${folder}/${api.split("/")[0]}`, { recursive: true });
  return Bun.serve({
    unix: `${folder}/${api}.sock`,
    fetch: async (request) => {
      const { pathname, search } = new URL(request.url);
      return Response.json({
        api,
        body: await request.text(),
        headers: request.headers.toJSON(),
        path: `${pathname}${search}`,
      } satisfies Received);
    },
  });
};

const start = (file: string, env: Record<string, string>) =>
  Bun.spawn(["bun", `${import.meta.dir}/${file}`], {
    env: { ...Bun.env, LINKS: folder, ...env },
    stdout: "inherit",
    stderr: "inherit",
  });

const processes = [
  start("previews.ts", { SOCKET_PATH: PREVIEWS_SOCKET, SECRETS }),
  start("gateway.ts", { SOCKET_PATH, PREVIEWS_SOCKET, PROXY_SECRET_FILE }),
];

const call = (host: string, path: string, init: RequestInit = {}) =>
  fetch(`http://${host}.rechop.test${path}`, {
    ...init,
    keepalive: false,
    unix: SOCKET_PATH,
  });

const statusOfRaw = (path: string) => {
  const { promise, resolve, reject } = Promise.withResolvers<number>();
  httpRequest(
    { headers: { host: "api.rechop.test" }, path, socketPath: SOCKET_PATH },
    (response) => {
      response.resume();
      resolve(response.statusCode ?? 0);
    },
  )
    .on("error", reject)
    .end();
  return promise;
};

const started = async (): Promise<void> => {
  try {
    expect((await call("www", "/")).status).toBe(404);
  } catch {
    await Bun.sleep(50);
    await started();
  }
};

const repeated = (init?: RequestInit) =>
  Promise.all(
    Array.from({ length: CALLS }, async () => {
      const response = await call("api", "/stores/1/cart/quote", init);
      const { api } = (await response.json()) as Partial<Received>;
      return api ?? response.status;
    }),
  );

beforeAll(started);

afterAll(async () => {
  for (const running of processes) {
    running.kill();
  }
  await rm(folder, { recursive: true });
});

describe("gateway", () => {
  test("opens the public routes of the API and nothing else", async () => {
    using _one = await serve("production/api-1");
    using _two = await serve("production/api-2");
    const statuses = await Promise.all(
      [
        "/stores/1/profile",
        "/openapi/public",
        "/",
        "/orders",
        "/health",
        "/mcp",
        "/openapi",
        "/openapi/json",
        "/api/auth/get-session",
      ].map(async (path) => [path, (await call("api", path)).status]),
    );
    expect(statuses.filter(([, status]) => status === 200)).toEqual([
      ["/stores/1/profile", 200],
      ["/openapi/public", 200],
    ]);
    expect(
      statuses.filter(([, status]) => status !== 200 && status !== 404),
    ).toEqual([]);
    expect((await call("www", "/stores/1/profile")).status).toBe(404);
    const elsewhere = await Promise.all(
      [
        "/stores/../orders",
        "/stores/%2e%2e/orders",
        "/stores/1/../../orders",
        "/stores/%2e%2e\\orders",
        "//stores/1/profile",
        "http://api.rechop.test/orders",
      ].map(statusOfRaw),
    );
    expect(new Set(elsewhere)).toEqual(new Set([404]));
  });

  test("forwards the call without what could identify its caller", async () => {
    using _one = await serve("production/api-1");
    using _two = await serve("production/api-2");
    const removed = FORGED;
    const response = await call("api", "/stores/1/cart/quote?locale=fr", {
      method: "POST",
      headers: {
        "cf-connecting-ip": "203.0.113.7",
        origin: "https://epices.example.com",
        ...removed,
      },
      body: '{"items":[]}',
    });
    const { body, headers, path } = (await response.json()) as Received;
    expect(path).toBe("/stores/1/cart/quote?locale=fr");
    expect(body).toBe('{"items":[]}');
    expect(headers).toMatchObject({
      "cf-connecting-ip": "203.0.113.7",
      origin: "https://epices.example.com",
    });
    expect(Object.keys(headers).filter((name) => name in removed)).toEqual([]);
  });

  test("lets in the session token of a customer, and no other credential", async () => {
    using _one = await serve("production/api-1");
    using _two = await serve("production/api-2");
    const token = `Bearer rcs_${"a-B_9".repeat(9).slice(0, 43)}`;
    const forwarded = async (authorization: string) => {
      const response = await call("api", "/stores/1/account", {
        headers: { authorization, cookie: "session=stolen" },
      });
      const { headers } = (await response.json()) as Received;
      return headers;
    };
    const allowed = await forwarded(token);
    expect(allowed).toMatchObject({ authorization: token });
    const refused = await Promise.all(
      [
        "Bearer an-api-key-of-the-dashboard",
        "Bearer rcs_short",
        `${token}x`,
        `${token}, Bearer other`,
        `Basic ${token}`,
        token.toLowerCase().replace("bearer", "bearer "),
      ].map(forwarded),
    );
    for (const headers of [allowed, ...refused]) {
      expect(headers.cookie).toBeUndefined();
    }
    expect(refused.map(({ authorization }) => authorization)).toEqual(
      refused.map(() => undefined) as never[],
    );
  });

  test("lets the state of a Google sign-in reach its two routes, and no other cookie", async () => {
    using _one = await serve("production/api-1");
    using _two = await serve("production/api-2");
    const state = `__Host-rcs_google_${"a-B_9".repeat(4).slice(0, 16)}=${"0af9".repeat(200)}`;
    const other = `__Host-rcs_google_${"Zz09_-".repeat(3).slice(0, 16)}=${"b1".repeat(300)}`;
    const cookie = [
      "session=stolen",
      state,
      "__Host-rcs_google_short=0af9",
      "__Host-rcs_google_aaaaaaaaaaaaaaaa=not-hex",
      "better-auth.session_token=stolen",
      other,
    ].join("; ");
    const forwarded = async (path: string) => {
      const response = await call("api", path, {
        headers: { cookie, authorization: "Bearer stolen" },
      });
      const { headers } = (await response.json()) as Received;
      return headers;
    };
    for (const path of [
      "/stores/google/callback?state=1&code=2",
      "/stores/google/start?attempt=3",
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: one call at a time keeps the answers readable
      const headers = await forwarded(path);
      expect(headers.cookie).toBe(`${state}; ${other}`);
      expect(headers.authorization).toBeUndefined();
    }
    for (const path of [
      "/stores/1/account",
      "/stores/1/account/google",
      "/stores/googles/callback",
      "/stores/1/google/callback",
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: one call at a time keeps the answers readable
      expect((await forwarded(path)).cookie).toBeUndefined();
    }
  });

  test("shares the calls between both processes, and keeps answering with one", async () => {
    using _one = await serve("production/api-1");
    {
      using _two = await serve("production/api-2");
      expect(new Set(await repeated())).toEqual(
        new Set(["production/api-1", "production/api-2"]),
      );
    }
    await rm(`${folder}/production/api-2.sock`, { force: true });
    const alone = Array.from({ length: CALLS }, () => "production/api-1");
    expect(await repeated()).toEqual(alone);
    expect(await repeated({ method: "POST", body: "{}" })).toEqual(alone);
  });

  test("sends a write once when a process dies while it answers", async () => {
    const seen: string[] = [];
    const dying = (name: string) =>
      Bun.listen({
        unix: `${folder}/production/${name}.sock`,
        socket: {
          data(socket, data) {
            seen.push(data.toString().split(" ")[0] as string);
            socket.terminate();
          },
        },
      });
    using _one = dying("api-1");
    using _two = dying("api-2");
    const write = await call("api", "/stores/1/withdrawals", {
      method: "POST",
      body: "{}",
    });
    expect(seen).toEqual(["POST"]);
    expect(write.status).toBe(503);
    expect(write.headers.get("access-control-allow-origin")).toBe("*");
    expect((await call("api", "/stores/1/profile")).status).toBe(503);
    expect(seen).toEqual(["POST", "GET", "GET"]);
  });

  test("sends the shop MCP of Spice World to the API, from its public origin and with the secret", async () => {
    using _one = await serve("production/api-1");
    using _two = await serve("production/api-2");
    const mcp = (host: string, to = "/shop/mcp") =>
      call(host, to, {
        method: "POST",
        headers: { "cf-connecting-ip": "203.0.113.8", ...FORGED },
        body: '{"jsonrpc":"2.0"}',
      });
    expect((await mcp("spice-world")).status).toBe(503);
    await Bun.write(PROXY_SECRET_FILE, "a-production-secret");
    const response = await mcp("spice-world");
    const { api, body, headers, path } = (await response.json()) as Received;
    expect(api).toStartWith("production/api-");
    expect([path, body]).toEqual(["/shop/mcp", '{"jsonrpc":"2.0"}']);
    expect(headers).toMatchObject({
      "cf-connecting-ip": "203.0.113.8",
      "x-proxy-secret": "a-production-secret",
      "x-public-origin": "https://spice-world.rechop.test",
    });
    expect(
      Object.keys(headers).filter(
        (name) =>
          name in FORGED &&
          name !== "x-proxy-secret" &&
          name !== "x-public-origin",
      ),
    ).toEqual([]);
    const elsewhere = await Promise.all([
      mcp("spice-world", "/shop/mcp/x"),
      mcp("spice-world", "/stores/1/profile"),
      mcp("api", "/shop/mcp"),
      mcp("dashboard", "/shop/mcp"),
    ]);
    expect(elsewhere.map(({ status }) => status)).toEqual([404, 404, 404, 404]);
    await rm(PROXY_SECRET_FILE);
  });

  test("sends the shop MCP of a preview to its own API, with its own secret", async () => {
    using _api = await serve("pr-7/api-1");
    using _shop = await serve("pr-7/shop");
    const mcp = () =>
      call("spice-world-pr-7", "/shop/mcp", {
        method: "POST",
        headers: FORGED,
        body: "{}",
      });
    expect((await mcp()).status).toBe(502);
    await Bun.write(`${SECRETS}/pr-7.secret`, "a-preview-secret");
    const { api, headers } = (await (await mcp()).json()) as Received;
    expect(api).toBe("pr-7/api-1");
    expect(headers).toMatchObject({
      "x-proxy-secret": "a-preview-secret",
      "x-public-origin": "https://spice-world-pr-7.rechop.test",
    });
    expect(headers.cookie).toBeUndefined();
    expect(headers.authorization).toBeUndefined();
    const page = await call("spice-world-pr-7", "/fr", { headers: FORGED });
    expect(await page.json()).toMatchObject({
      api: "pr-7/shop",
      headers: { cookie: "session=stolen" },
    });
  });

  test("leaves the previews as they are", async () => {
    using _api = await serve("pr-7/api-1");
    const response = await call("api-pr-7", "/orders", {
      headers: { cookie: "session=1" },
    });
    expect(await response.json()).toMatchObject({
      api: "pr-7/api-1",
      headers: { cookie: "session=1" },
      path: "/orders",
    });
    expect((await call("dashboard-pr-7", "/")).status).toBe(502);
  });
});
