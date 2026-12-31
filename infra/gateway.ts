import { isShopMcp, readSecret, toShopMcp } from "./shop-mcp.ts";

const LINKS = Bun.env.LINKS ?? "/var/lib/rechop";
const SECRET =
  Bun.env.PROXY_SECRET_FILE ?? "/etc/rechop-gateway/production.secret";
const SHOP = /^spice-world\./u;
const PREVIEWS = Bun.env.PREVIEWS_SOCKET ?? "/run/rechop/previews/http.sock";
const PUBLIC_API = /^api\./u;
const PUBLIC_PATH = /^\/(?:stores\/|openapi\/public$)/u;
const APIS = ["api-1", "api-2"] as const;
const CUSTOMER_TOKEN = /^Bearer rcs_[\w-]{43}$/u;
const GOOGLE_PATH = /^\/stores\/google\//u;
const GOOGLE_STATE = /^__Host-rcs_google_[\w-]{16}=[0-9a-f]{1,3000}$/u;
const NEVER_FORWARDED = [
  "cookie",
  "x-api-key",
  "x-proxy-secret",
  "x-public-origin",
  "x-shopper-ip",
];
const NEVER_REACHED = new Set([
  "ConnectionRefused",
  "ECONNREFUSED",
  "ENOENT",
  "FailedToOpenSocket",
]);
const UNAVAILABLE = {
  "access-control-allow-origin": "*",
  "content-type": "application/problem+json",
};

const address = { unix: Bun.env.SOCKET_PATH as string };
Object.assign(address, { idleTimeout: 120 });

const send = (request: Request, socket: string) =>
  fetch(request, {
    decompress: false,
    keepalive: false,
    redirect: "manual",
    unix: socket,
  });

const unavailable = () =>
  Response.json(
    { status: 503, title: "Service Unavailable" },
    { status: 503, headers: UNAVAILABLE },
  );

let turn = 0;

const inTurn = () => {
  turn = (turn + 1) % APIS.length;
  return [...APIS.slice(turn), ...APIS.slice(0, turn)];
};

const canRepeat = ({ method }: Request, error: unknown) =>
  method === "GET" ||
  (error instanceof Error &&
    "code" in error &&
    NEVER_REACHED.has(String(error.code)));

const callApi = async (
  request: Request,
  [api, ...others] = inTurn(),
): Promise<Response> => {
  try {
    return await send(request, `${LINKS}/production/${api}.sock`);
  } catch (error) {
    return others.length > 0 && canRepeat(request, error)
      ? await callApi(request, others)
      : unavailable();
  }
};

const googleStates = (cookies: string | null) =>
  (cookies ?? "")
    .split(";")
    .map((pair) => pair.trim())
    .filter((pair) => GOOGLE_STATE.test(pair))
    .join("; ");

const publicApi = (request: Request, pathname: string) => {
  const states = GOOGLE_PATH.test(pathname)
    ? googleStates(request.headers.get("cookie"))
    : "";
  for (const name of NEVER_FORWARDED) {
    request.headers.delete(name);
  }
  if (states) {
    request.headers.set("cookie", states);
  }
  if (!CUSTOMER_TOKEN.test(request.headers.get("authorization") ?? "")) {
    request.headers.delete("authorization");
  }
  return callApi(request);
};

const shopMcp = async (request: Request, hostname: string) => {
  const secret = await readSecret(SECRET);
  return secret
    ? await callApi(toShopMcp(request, hostname, secret))
    : unavailable();
};

Bun.serve({
  ...address,
  fetch(request) {
    const { hostname, pathname } = new URL(request.url);
    if (SHOP.test(hostname) && isShopMcp(pathname)) {
      return shopMcp(request, hostname);
    }
    if (PUBLIC_API.test(hostname) && PUBLIC_PATH.test(pathname)) {
      return publicApi(request, pathname);
    }
    return PUBLIC_API.test(hostname)
      ? new Response("Not Found", { status: 404 })
      : send(request, PREVIEWS);
  },
  error: () => new Response("Previews unavailable", { status: 502 }),
});
