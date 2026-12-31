import { isShopMcp, readSecret, toShopMcp } from "./shop-mcp.ts";

const LINKS = Bun.env.LINKS ?? "/var/lib/rechop";
const SECRETS = Bun.env.SECRETS ?? "/etc/rechop-previews";
const PREVIEW =
  /^(?<name>dashboard|spice-world|landing|api)-(?<stage>pr-\d+)\./u;
const SOCKETS = {
  api: "api-1",
  dashboard: "app",
  landing: "site",
  "spice-world": "shop",
} as const;

const address = { unix: Bun.env.SOCKET_PATH as string };
Object.assign(address, { idleTimeout: 120 });

const send = (request: Request, socket: string) =>
  fetch(request, {
    decompress: false,
    keepalive: false,
    redirect: "manual",
    unix: socket,
  });

const shopMcp = async (request: Request, hostname: string, stage: string) => {
  const secret = await readSecret(`${SECRETS}/${stage}.secret`);
  return secret
    ? await send(
        toShopMcp(request, hostname, secret),
        `${LINKS}/${stage}/${SOCKETS.api}.sock`,
      )
    : new Response("Preview unavailable", { status: 502 });
};

Bun.serve({
  ...address,
  fetch(request) {
    const { hostname, pathname } = new URL(request.url);
    const target = PREVIEW.exec(hostname)?.groups;
    if (!target) {
      return new Response("Not Found", { status: 404 });
    }
    const { name, stage } = target as {
      name: keyof typeof SOCKETS;
      stage: string;
    };
    if (name === "spice-world" && isShopMcp(pathname)) {
      return shopMcp(request, hostname, stage);
    }
    return send(request, `${LINKS}/${stage}/${SOCKETS[name]}.sock`);
  },
  error: () => new Response("Preview unavailable", { status: 502 }),
});
