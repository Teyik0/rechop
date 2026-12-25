const LINKS = Bun.env.LINKS ?? "/var/lib/rechop";
const PREVIEW =
  /^(?<name>dashboard|spice-world|landing|api)-(?<stage>pr-\d+)\./u;
const SOCKETS = {
  api: "api-1",
  dashboard: "app",
  landing: "site",
  "spice-world": "shop",
} as const;
const PUBLIC_API = /^api\./u;
const PUBLIC_PATH = /^\/(?:stores\/|openapi\/public$)/u;
const APIS = ["api-1", "api-2"] as const;
const NEVER_FORWARDED = ["cookie", "x-proxy-secret"];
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
    unix: `${LINKS}/${socket}.sock`,
  });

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
    return await send(request, `production/${api}`);
  } catch (error) {
    return others.length > 0 && canRepeat(request, error)
      ? await callApi(request, others)
      : Response.json(
          { status: 503, title: "Service Unavailable" },
          { status: 503, headers: UNAVAILABLE },
        );
  }
};

const publicApi = (request: Request) => {
  for (const name of NEVER_FORWARDED) {
    request.headers.delete(name);
  }
  return callApi(request);
};

Bun.serve({
  ...address,
  fetch(request) {
    const { hostname, pathname } = new URL(request.url);
    if (PUBLIC_API.test(hostname) && PUBLIC_PATH.test(pathname)) {
      return publicApi(request);
    }
    const preview = PREVIEW.exec(hostname)?.groups;
    if (!preview) {
      return new Response("Not Found", { status: 404 });
    }
    const name = SOCKETS[preview.name as keyof typeof SOCKETS];
    return send(request, `${preview.stage}/${name}`);
  },
  error: () => new Response("Preview unavailable", { status: 502 }),
});
