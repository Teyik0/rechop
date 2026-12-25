const LINKS = Bun.env.LINKS ?? "/var/lib/rechop";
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

Bun.serve({
  ...address,
  fetch(request) {
    const target = PREVIEW.exec(new URL(request.url).hostname)?.groups;
    if (!target) {
      return new Response("Not Found", { status: 404 });
    }
    const name = SOCKETS[target.name as keyof typeof SOCKETS];
    return fetch(request, {
      decompress: false,
      keepalive: false,
      redirect: "manual",
      unix: `${LINKS}/${target.stage}/${name}.sock`,
    });
  },
  error: () => new Response("Preview unavailable", { status: 502 }),
});
