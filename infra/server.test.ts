import { beforeAll, describe, expect, test } from "bun:test";
import {
  chmod,
  mkdir,
  mkdtemp,
  readdir,
  readlink,
  rm,
  symlink,
} from "node:fs/promises";
import { tmpdir } from "node:os";

import { $ } from "bun";

const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const GATEWAY = "/run/rechop/gateway/http.sock";
const LINKS = "/var/lib/rechop";
const ASSET = /\/_client\/[\w-]+\.js/u;
const PORT_OWNER = /"(?:bun|server|http)/iu;
const SLOW = 180_000;
const VISITORS = 8;
const SHOP = Bun.env.SHOP_HOST as string;

const SSH = [
  "ssh",
  "-i",
  Bun.env.PREVIEW_KEY as string,
  "-o",
  "BatchMode=yes",
  "-o",
  "StrictHostKeyChecking=accept-new",
  "rechop-deploy@localhost",
];

const archive = Bun.file(Bun.env.ARCHIVE as string);

const deploy = async (scope: string, args: string[], stdin?: Bun.BunFile) => {
  const command =
    scope === "preview"
      ? [...SSH, args.join(" ")]
      : ["rechop-deploy", scope, ...args];
  const run = Bun.spawn(command, {
    stdin: stdin ?? "ignore",
    stderr: "pipe",
  });
  const [code, stdout, stderr] = await Promise.all([
    run.exited,
    new Response(run.stdout).text(),
    new Response(run.stderr).text(),
  ]);
  return { code, output: `${stdout}${stderr}` };
};

const changed = async (change: (folder: string) => Promise<unknown>) => {
  const folder = await mkdtemp(`${tmpdir()}/rechop-changed-`);
  await $`tar --extract --zstd --file ${archive.name} --directory ${folder}`;
  await change(folder);
  await $`tar --create --zstd --file ${folder}.tar.zst --directory ${folder} .`;
  await rm(folder, { recursive: true });
  return Bun.file(`${folder}.tar.zst`);
};

const get = (unix: string, url: string, init: RequestInit = {}) =>
  fetch(url, { ...init, keepalive: false, redirect: "manual", unix });

const preview = (host: string, path = "/", init?: RequestInit) =>
  get(GATEWAY, `http://${host}.rechop.test${path}`, init);

const shopMcp = async (host: string) => {
  const response = await preview(host, "/shop/mcp", {
    method: "POST",
    headers: {
      accept: "application/json, text/event-stream",
      "cf-connecting-ip": "203.0.113.9",
      "content-type": "application/json",
      "mcp-protocol-version": "2025-06-18",
    },
    body: JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      method: "initialize",
      params: {
        protocolVersion: "2025-06-18",
        capabilities: {},
        clientInfo: { name: "server-test", version: "1.0.0" },
      },
    }),
  });
  return { status: response.status, text: await response.text() };
};

const active = async (prefix: string) =>
  (
    await $`systemctl list-units --state=active --no-legend --plain ${`${prefix}*`}`.text()
  )
    .split("\n")
    .flatMap((line) => line.split(" ")[0] || []);

const release = async (stage: string) =>
  (await readlink(`${LINKS}/${stage}/app.sock`)).split("/").at(-2) as string;

const statusesDuring = async (
  work: Promise<unknown>,
  call: () => Promise<Response>,
) => {
  const seen = new Map<string, number>();
  const over = new AbortController();
  const visit = async (): Promise<void> => {
    if (over.signal.aborted) {
      return;
    }
    let status: string;
    try {
      const response = await call();
      await response.arrayBuffer();
      status = String(response.status);
    } catch (error) {
      status = String(error);
    }
    seen.set(status, (seen.get(status) ?? 0) + 1);
    await visit();
  };
  const visitors = Array.from({ length: VISITORS }, visit);
  try {
    await work;
  } finally {
    over.abort();
    await Promise.all(visitors);
  }
  return Object.fromEntries(seen);
};

describe("preview", () => {
  test(
    "answers on its four addresses, and only there",
    async () => {
      const { code, output } = await deploy(
        "preview",
        ["up", "pr-1", COMMIT],
        archive,
      );
      expect(output).toContain("✓ pr-1 runs");
      expect(code).toBe(0);
      const [app, api, shop, site, missing, unknown, mcp] = await Promise.all([
        preview("dashboard-pr-1", "/en/signin"),
        preview("api-pr-1", "/health"),
        preview("spice-world-pr-1", "/_furin/health/ready"),
        preview("landing-pr-1", "/fr"),
        preview("dashboard-pr-2"),
        preview("www"),
        shopMcp("spice-world-pr-1"),
      ]);
      expect([
        app.status,
        api.status,
        shop.status,
        site.status,
        missing.status,
        unknown.status,
        mcp.status,
      ]).toEqual([200, 200, 200, 200, 502, 404, 200]);
      expect(mcp.text).toContain('"protocolVersion":"2025-06-18"');
      expect(await Bun.file("/etc/rechop-previews/pr-1.secret").text()).toBe(
        await Bun.file("/etc/rechop/pr-1.secret").text(),
      );
    },
    SLOW,
  );

  test(
    "updates under load without an error, and keeps the files open pages still ask for",
    async () => {
      const page = await (await preview("dashboard-pr-1", "/en/signin")).text();
      const asset = ASSET.exec(page)?.[0] as string;
      const before = await release("pr-1");
      await $`find /opt/rechop/releases/pr-1 -name ${asset.split("/").at(-1)} -exec touch --date=${"8 days ago"} {} +`;
      const next = await changed(
        (folder) =>
          $`find ${folder}/dashboard/client -name ${asset.split("/").at(-1)} -delete`,
      );
      const statuses = await statusesDuring(
        deploy("preview", ["up", "pr-1", COMMIT], next),
        () => preview("api-pr-1", "/health"),
      );
      expect(Object.keys(statuses)).toEqual(["200"]);
      expect(await release("pr-1")).not.toBe(before);
      expect(await active("rechop-preview@pr-1-")).toHaveLength(4);
      expect((await preview("dashboard-pr-1", asset)).status).toBe(200);
      await next.delete();
    },
    SLOW,
  );

  test(
    "keeps the running release when the new one cannot start",
    async () => {
      const before = await release("pr-1");
      const broken = await changed((folder) =>
        Bun.write(
          `${folder}/env.json`,
          JSON.stringify({
            api: {},
            front: {},
            shop: {
              RECHOP_API_URL: "https://api-pr-1.rechop.test",
              RECHOP_STORE_ID: crypto.randomUUID(),
            },
          }),
        ),
      );
      const { code, output } = await deploy(
        "preview",
        ["up", "pr-1", COMMIT],
        broken,
      );
      await broken.delete();
      expect(output).toContain("does not answer /health");
      expect(code).toBe(1);
      expect(await release("pr-1")).toBe(before);
      expect(await active("rechop-preview@pr-1-")).toHaveLength(4);
      expect((await preview("api-pr-1", "/health")).status).toBe(200);
    },
    SLOW,
  );

  test(
    "refuses an archive that names no store for the storefront",
    async () => {
      const before = await release("pr-1");
      const unnamed = await changed((folder) =>
        Bun.write(`${folder}/env.json`, '{"api":{},"front":{}}'),
      );
      const { code, output } = await deploy(
        "preview",
        ["up", "pr-1", COMMIT],
        unnamed,
      );
      await unnamed.delete();
      expect(output).toContain("names no store for the storefront");
      expect(code).toBe(1);
      expect(await release("pr-1")).toBe(before);
    },
    SLOW,
  );

  test(
    "runs a release made before the landing, then one that has it",
    async () => {
      const older = await changed((folder) =>
        rm(`${folder}/landing`, { recursive: true }),
      );
      expect(
        await deploy("preview", ["up", "pr-1", COMMIT], older),
      ).toMatchObject({ code: 0 });
      await older.delete();
      expect(await active("rechop-preview@pr-1-")).toHaveLength(3);
      expect((await preview("landing-pr-1", "/fr")).status).toBe(502);
      expect((await preview("dashboard-pr-1", "/en/signin")).status).toBe(200);
      expect(
        await deploy("preview", ["up", "pr-1", COMMIT], archive),
      ).toMatchObject({ code: 0 });
      expect(await active("rechop-preview@pr-1-")).toHaveLength(4);
      expect((await preview("landing-pr-1", "/fr")).status).toBe(200);
    },
    SLOW,
  );

  test(
    "serves the running release again when a deploy stopped halfway",
    async () => {
      const running = await release("pr-1");
      const halfway = "/opt/rechop/releases/pr-1/zzzzzzzz-halfway";
      const api = `${LINKS}/pr-1/api-1.sock`;
      await mkdir(halfway);
      await rm(api);
      await symlink("/run/rechop/pr-1-zzzzzzzz-halfway-api-1/http.sock", api);
      expect((await preview("api-pr-1", "/health")).status).toBe(502);
      expect(await deploy("preview", ["up", "pr-1", COMMIT])).toMatchObject({
        code: 1,
      });
      expect(await release("pr-1")).toBe(running);
      expect((await preview("api-pr-1", "/health")).status).toBe(200);
      expect(await readdir("/opt/rechop/releases/pr-1")).toHaveLength(1);
    },
    SLOW,
  );

  test(
    "refuses an archive that leads to another file of the server",
    async () => {
      const secret = "/etc/rechop/pr-1.secret";
      const before = await release("pr-1");
      const archives = await Promise.all(
        [
          ["--symbolic", secret, "env.json"],
          ["--symbolic", "/etc", "storefront"],
          ["--physical", "server", "copy"],
        ].map(([kind, target, name]) =>
          changed(async (folder) => {
            await rm(`${folder}/${name}`, { force: true, recursive: true });
            await $`ln ${kind} ${target} ${name}`.cwd(folder);
          }),
        ),
      );
      for (const given of archives) {
        // biome-ignore lint/performance/noAwaitInLoops: the server runs one deploy at a time
        const { code, output } = await deploy(
          "preview",
          ["up", "pr-1", COMMIT],
          given,
        );
        expect(output).toBe("✗ the archive may only hold files and folders\n");
        expect(code).toBe(1);
        await given.delete();
      }
      expect(await release("pr-1")).toBe(before);
    },
    SLOW,
  );

  test("refuses another stage, command or commit", async () => {
    const refused = await Promise.all([
      deploy("preview", ["up", "production", COMMIT], archive),
      deploy("preview", ["down", "production"]),
      deploy("production", ["down", "pr-1"]),
      deploy("preview", ["up", "pr-3", "main"], archive),
      deploy("preview", ["down", "../pr-1"]),
      deploy("preview", ["bash"]),
      deploy("preview", []),
    ]);
    expect(refused.map(({ code }) => code)).toEqual([1, 1, 1, 1, 1, 1, 1]);
    expect((await preview("api-pr-1", "/health")).status).toBe(200);
  });
});

describe("production", () => {
  beforeAll(async () => {
    await deploy("production", ["up", "production", COMMIT], archive);
  }, SLOW);

  const shop = () =>
    get(`${LINKS}/production/shop.sock`, `http://${SHOP}/_furin/health/ready`);
  const health = (name: string) =>
    get(`${LINKS}/production/${name}.sock`, "http://api.internal/health");

  test("serves the shop from two API processes", async () => {
    expect(await active("rechop-production@")).toHaveLength(5);
    expect((await shop()).status).toBe(200);
    expect((await health("api-1")).status).toBe(200);
    expect((await health("api-2")).status).toBe(200);
  });

  test("answers the shop MCP through the gateway, on the shop's own address", async () => {
    const mcp = await shopMcp(SHOP.replace(".rechop.test", ""));
    expect(mcp.status).toBe(200);
    expect(mcp.text).toContain('"protocolVersion":"2025-06-18"');
  });

  const answersAgain = async (name: string): Promise<void> => {
    try {
      expect((await health(name)).status).toBe(200);
    } catch {
      await Bun.sleep(250);
      await answersAgain(name);
    }
  };
  const profile = async () => {
    const served = await get(
      `${LINKS}/production/api-1.sock`,
      `http://api.internal/stores/host/${SHOP}`,
    );
    const { id } = (await served.json()) as { id: string };
    return `/stores/${id}/profile`;
  };

  test("opens the public routes of the API to any site, and nothing else", async () => {
    const path = await profile();
    const site = { headers: { origin: "https://epices.example.com" } };
    const [store, document, orders, alive] = await Promise.all([
      preview("api", path, site),
      preview("api", "/openapi/public", site),
      preview("api", "/orders", site),
      preview("api", "/health", site),
    ]);
    expect([
      store.status,
      document.status,
      orders.status,
      alive.status,
    ]).toEqual([200, 200, 404, 404]);
    expect(store.headers.get("access-control-allow-origin")).toBe("*");
    expect(await document.json()).toMatchObject({
      servers: [{ url: "https://api.rechop.test" }],
    });
  });

  test(
    "keeps the public API answering while one process is stopped",
    async () => {
      const path = await profile();
      const unit = `rechop-production@${await release("production")}`.replace(
        "-app",
        "-api-2.service",
      );
      const statuses = await statusesDuring(
        (async () => {
          await $`systemctl stop ${unit}`;
          await Bun.sleep(2000);
          await $`systemctl start ${unit}`;
        })(),
        () => preview("api", path),
      );
      expect(Object.keys(statuses)).toEqual(["200"]);
      await answersAgain("api-2");
    },
    SLOW,
  );

  test(
    "loses under 1% of the calls when a process is killed, and starts it again",
    async () => {
      const unit = `rechop-production@${await release("production")}`.replace(
        "-app",
        "-api-1.service",
      );
      const statuses = await statusesDuring(
        (async () => {
          await $`systemctl kill --signal=KILL ${unit}`;
          await Bun.sleep(8000);
        })(),
        () => preview("api", `/stores/host/${SHOP}?x=${crypto.randomUUID()}`),
      );
      const { 200: served = 0, ...failed } = statuses;
      const lost = Object.values(failed).reduce((sum, count) => sum + count, 0);
      console.log("while a process was killed:", statuses);
      expect(served).toBeGreaterThan(VISITORS * 10);
      expect(lost).toBeLessThan(served / 100);
      expect((await health("api-1")).status).toBe(200);
      expect(
        (await $`systemctl show --property=NRestarts ${unit}`.text()).trim(),
      ).toBe("NRestarts=1");
    },
    SLOW,
  );

  test(
    "goes back to the release before, without an error",
    async () => {
      const first = await release("production");
      const next = await changed((folder) =>
        Bun.write(`${folder}/storefront/client/only-next.js`, ""),
      );
      await deploy("production", ["up", "production", COMMIT], next);
      await next.delete();
      expect(await release("production")).not.toBe(first);
      let result = { code: -1, output: "" };
      const statuses = await statusesDuring(
        (async () => {
          result = await deploy("production", ["rollback", "production"]);
        })(),
        shop,
      );
      expect(result).toMatchObject({ code: 0 });
      expect(Object.keys(statuses)).toEqual(["200"]);
      expect(await release("production")).toBe(first);
      const kept = `/opt/rechop/releases/production/${first
        .slice("production-".length)
        .replace("-app", "")}/storefront/client/only-next.js`;
      expect(await Bun.file(kept).exists()).toBe(true);
      expect(await active("rechop-production@")).toHaveLength(5);
      expect(
        await deploy("production", ["rollback", "production"]),
      ).toMatchObject({ code: 1 });
    },
    SLOW,
  );
});

describe("server", () => {
  test("hides production from the previews", async () => {
    const as = (user: string, socket: string) =>
      $`sudo -u ${user} curl --silent --max-time 5 --output /dev/null --unix-socket ${socket} http://x/health`
        .quiet()
        .nothrow();
    const production = `${LINKS}/production/api-1.sock`;
    expect((await as("rechop-production", production)).exitCode).toBe(0);
    expect((await as("rechop-preview", production)).exitCode).not.toBe(0);
    expect((await as("rechop-gateway", GATEWAY)).exitCode).toBe(0);
    expect((await as("rechop-preview", GATEWAY)).exitCode).not.toBe(0);
    const gateway = (
      await $`systemctl show --property=MainPID --value rechop-gateway`.text()
    ).trim();
    const stopped = await $`sudo -u rechop-preview kill ${gateway}`
      .quiet()
      .nothrow();
    expect(stopped.exitCode).not.toBe(0);
    const groups = (
      await $`systemctl show --property=SupplementaryGroups --value rechop-tunnel`.text()
    ).trim();
    const tunnel =
      await $`systemd-run --quiet --wait --uid=rechop-tunnel --property=${`SupplementaryGroups=${groups}`} curl --silent --max-time 5 --output /dev/null --unix-socket ${GATEWAY} http://x/`
        .quiet()
        .nothrow();
    expect(tunnel.exitCode).toBe(0);
    const secrets = await $`sudo -u rechop-preview ls /etc/rechop`
      .quiet()
      .nothrow();
    expect(secrets.exitCode).not.toBe(0);
    const reads = async (user: string, path: string) =>
      (await $`sudo -u ${user} cat ${path}`.quiet().nothrow()).exitCode === 0;
    const shared = "/etc/rechop-gateway/production.secret";
    const own = "/etc/rechop-previews/pr-1.secret";
    expect(
      await Promise.all([
        reads("rechop-gateway", shared),
        reads("rechop-previews", own),
        reads("rechop-preview", shared),
        reads("rechop-preview", own),
        reads("rechop-previews", shared),
        reads("rechop-tunnel", shared),
        reads("rechop-tunnel", own),
      ]),
    ).toEqual([true, true, false, false, false, false, false]);
  });

  test("leads nowhere when a preview links its socket to production", async () => {
    const own = await readlink(`${LINKS}/pr-1/api-1.sock`);
    const production = await readlink(`${LINKS}/production/api-1.sock`);
    expect((await preview("api-pr-1", "/health")).status).toBe(200);
    await $`sudo -u rechop-preview mv ${own} ${own}.kept`;
    try {
      await $`sudo -u rechop-preview ln --symbolic ${production} ${own}`;
      expect((await preview("api-pr-1", "/health")).status).toBe(502);
    } finally {
      await $`sudo -u rechop-preview mv ${own}.kept ${own}`;
    }
    expect((await preview("api-pr-1", "/health")).status).toBe(200);
  });

  test("keeps the apps off the private network", async () => {
    const [unit] = await active("rechop-production@");
    const group = (
      await $`systemctl show --property=ControlGroup --value ${unit}`.text()
    ).trim();
    const [address] = (await $`hostname -I`.text()).split(" ");
    const connect = `timeout 2 bash -c '</dev/tcp/${address}/5432'`;
    const run = (script: string) => $`sh -c ${script}`.quiet().nothrow();
    expect((await run(connect)).exitCode).toBe(0);
    const inside = await run(
      `echo $$ > /sys/fs/cgroup${group}/cgroup.procs && echo joined && ${connect}`,
    );
    expect(inside.stdout.toString()).toBe("joined\n");
    expect(inside.exitCode).not.toBe(0);
  });

  test("lets no preview hold the lock of the deploys", async () => {
    const lock = "/etc/rechop/deploy.lock";
    const held = await $`sudo -u rechop-preview flock --nonblock ${lock} true`
      .quiet()
      .nothrow();
    expect(held.exitCode).not.toBe(0);
    expect(await Bun.file("/run/rechop-deploy.lock").exists()).toBe(false);

    const deploying = Bun.spawn(["flock", lock, "sleep", "3"]);
    await Bun.sleep(500);
    const start = performance.now();
    expect(await deploy("preview", ["status"])).toMatchObject({ code: 0 });
    expect(performance.now() - start).toBeGreaterThan(2000);
    expect(await deploying.exited).toBe(0);
  });

  test("opens no port", async () => {
    const ports =
      await $`ss --listening --tcp --udp --numeric --processes --no-header`.text();
    expect(ports).not.toMatch(PORT_OWNER);
  });

  test(
    "keeps nothing of a closed pull request",
    async () => {
      expect(await deploy("preview", ["down", "pr-1"])).toMatchObject({
        code: 0,
      });
      const files = (folder: string) =>
        Array.fromAsync(
          new Bun.Glob("pr-1*").scan({ cwd: folder, onlyFiles: false }),
        );
      expect([
        ...(await active("rechop-preview@")),
        ...(await files("/etc/rechop")),
        ...(await files("/opt/rechop/releases")),
        ...(await files(LINKS)),
      ]).toEqual([]);
      expect((await preview("dashboard-pr-1", "/en/signin")).status).toBe(502);
    },
    SLOW,
  );
});

describe("setup, run again on a server in service", () => {
  const UNITS = "/etc/systemd/system";
  const TOKEN = "/etc/rechop/tunnel.token";
  const CONNECTOR = "/usr/local/bin/rechop-test-connector";
  const VALID = "a token the test connector accepts";
  const SPARE = "rechop-tunnel-spare-";
  const tunnels = ["rechop-tunnel", `${SPARE}*`];
  const setup = async (token = "") => {
    const { exitCode, stderr, stdout } = await $`${import.meta.dir}/setup.sh`
      .env({ ...Bun.env, TUNNEL_TOKEN: token })
      .quiet()
      .nothrow();
    return { code: exitCode, output: `${stdout}${stderr}` };
  };
  const connected = async () =>
    (await $`systemctl is-active --quiet ${tunnels}`.quiet().nothrow())
      .exitCode === 0;
  const processOf = (unit: string) =>
    $`systemctl show --property=MainPID --value ${unit}`.text();
  const standIn = (unit: string) => `${UNITS}/${unit}.service.d`;
  const stopHalfWay = async () => {
    await $`cp ${UNITS}/rechop-tunnel.service /run/systemd/system/${SPARE}1.service`;
    await $`systemctl daemon-reload`;
    await $`systemctl start ${SPARE}1`;
  };

  beforeAll(async () => {
    await Bun.write(
      CONNECTOR,
      `#!/bin/bash
[ "$(cat "$1")" = '${VALID}' ] || exit 1
trap 'sleep 2; exit 0' TERM
systemd-notify --ready
sleep infinity &
wait
`,
    );
    await chmod(CONNECTOR, 0o755);
    await Promise.all(
      ["rechop-tunnel", SPARE].map((unit) =>
        Bun.write(
          `${standIn(unit)}/connector.conf`,
          `[Service]\nNotifyAccess=all\nExecStart=\nExecStart=${CONNECTOR} %d/token\n`,
        ),
      ),
    );
    expect(await setup(VALID)).toMatchObject({ code: 0 });
    expect(await connected()).toBe(true);
  }, SLOW);

  test(
    "restarts the tunnel without a moment out of service, between two deploys",
    async () => {
      const before = await processOf("rechop-tunnel");
      const gateway = await processOf("rechop-gateway");
      const deploying = Bun.spawn([
        "sudo",
        "-u",
        "rechop-deploy",
        "sleep",
        "9",
      ]);
      const over = new AbortController();
      const seen = { checks: 0, cut: 0 };
      const watch = async (): Promise<void> => {
        if (over.signal.aborted) {
          return;
        }
        seen.checks += 1;
        seen.cut += (await connected()) ? 0 : 1;
        await watch();
      };
      const watching = watch();
      const running = setup();
      await deploying.exited;
      expect(await processOf("rechop-tunnel")).toBe(before);
      await Bun.sleep(2000);
      const free =
        await $`flock --nonblock /etc/rechop/deploy.lock true`.nothrow();
      const { code, output } = await running;
      over.abort();
      await watching;

      expect(output).toContain("✓ server ready");
      expect(code).toBe(0);
      expect(free.exitCode).toBe(1);
      expect(seen.checks).toBeGreaterThan(100);
      expect(seen.cut).toBe(0);
      expect(await processOf("rechop-tunnel")).not.toBe(before);
      expect(await processOf("rechop-gateway")).toBe(gateway);
      expect(
        await $`systemctl list-units --no-legend ${`${SPARE}*`}`.text(),
      ).toBe("");
      expect((await preview("api", "/openapi/public")).status).toBe(200);
    },
    SLOW,
  );

  test(
    "replaces a gateway that another version of the setup started",
    async () => {
      await $`systemctl restart rechop-gateway`;
      const before = await processOf("rechop-gateway");
      expect(await setup()).toMatchObject({ code: 0 });
      expect(await processOf("rechop-gateway")).not.toBe(before);
    },
    SLOW,
  );

  test(
    "installs the tunnel that a run stopped half way did not",
    async () => {
      await stopHalfWay();
      await $`systemctl stop rechop-tunnel`;
      await rm(`${UNITS}/rechop-tunnel.service`);
      await rm(TOKEN);
      const { code, output } = await setup(VALID);
      expect(output).toContain("✓ server ready");
      expect(code).toBe(0);
      expect((await $`systemctl is-active rechop-tunnel`.text()).trim()).toBe(
        "active",
      );
      expect(
        await $`systemctl list-units --no-legend ${`${SPARE}*`}`.text(),
      ).toBe("");
      expect(await Bun.file(TOKEN).text()).toBe(VALID);
    },
    SLOW,
  );

  test(
    "leaves the tunnel in service as it is when cloudflared refuses the new token, even after a run stopped half way",
    async () => {
      await stopHalfWay();
      await rm(standIn(SPARE), { recursive: true });
      const before = await processOf("rechop-tunnel");
      const { code, output } = await setup("<token>");
      expect(output).toContain("token is not valid");
      expect(output).toContain("✗ the new tunnel does not connect");
      expect(output).not.toContain("✓ server ready");
      expect(code).toBe(1);
      expect(await Bun.file(TOKEN).text()).toBe(VALID);
      expect(await Bun.file(`${TOKEN}.next`).exists()).toBe(false);
      expect(await processOf("rechop-tunnel")).toBe(before);
      expect(await connected()).toBe(true);
    },
    SLOW,
  );

  test(
    "is not ready while the public API does not answer",
    async () => {
      const units = await active("rechop-production@");
      const apis = units.filter((unit) => unit.includes("-api-"));
      await $`systemctl stop ${apis}`;
      try {
        const { code, output } = await setup();
        expect(output).toContain(
          "✗ the gateway answers 503 to api.local/openapi/public",
        );
        expect(code).toBe(1);
      } finally {
        await $`systemctl start ${apis}`;
      }
    },
    SLOW,
  );
});
