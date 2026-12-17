const PREVIEW = /^(?<name>app|shop|api)-(?<stage>pr-\d+)\./u;
const LINKS = "/var/lib/rechop";

const address = { unix: Bun.env.SOCKET_PATH as string };
Object.assign(address, { idleTimeout: 120 });

Bun.serve({
  ...address,
  fetch(request) {
    const target = PREVIEW.exec(new URL(request.url).hostname)?.groups;
    if (!target) {
      return new Response("Not Found", { status: 404 });
    }
    const name = target.name === "api" ? "api-1" : target.name;
    return fetch(request, {
      decompress: false,
      keepalive: false,
      redirect: "manual",
      unix: `${LINKS}/${target.stage}/${name}.sock`,
    });
  },
  error: () => new Response("Preview unavailable", { status: 502 }),
});
