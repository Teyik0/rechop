import {
  chmod,
  cp,
  mkdir,
  readdir,
  readlink,
  rename,
  rm,
  stat,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";

import { $ } from "bun";

const RELEASES = "/opt/rechop/releases";
const ENVS = "/etc/rechop";
const LINKS = "/var/lib/rechop";
const RUN = "/run/rechop";
const READY_MS = 60_000;
const ASSETS_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PREVIEWS = 4;
const COMMIT = /^[0-9a-f]{40}$/u;
const LINKED = "! -type d ( ! -type f -o -links +1 )".split(" ");
const APP_SOCKET = /-app\/http\.sock$/u;
const FOLDERS = {
  shop: "storefront",
  app: "dashboard",
  site: "landing",
} as const;
const FRONTS = ["shop", "app", "site"] as const;
const SCOPES = {
  production: {
    stage: /^production$/u,
    apis: ["api-1", "api-2"],
    kept: 3,
    gateway: "rechop-gateway",
  },
  preview: {
    stage: /^pr-\d{1,6}$/u,
    apis: ["api-1"],
    kept: 1,
    gateway: "rechop-previews",
  },
};
const USAGE = `rechop-deploy <production|preview> <command>
  status                    what runs, per stage
  check <stage>             fails when the server has no room for it
  up <stage> <commit>       starts the release read from stdin, then stops the old one
  rollback <stage>          goes back to the release before the current one, and removes that one
  down <stage>              removes the stage`;

type Settings = Record<"api" | "front", Record<string, string>> & {
  shop?: Record<string, string>;
};

class Refused extends Error {}

const [scope = "", ...typed] = process.argv.slice(2);
if (!(scope === "production" || scope === "preview")) {
  console.error(USAGE);
  process.exit(2);
}
const { apis, gateway, kept, stage: allowed } = SCOPES[scope];
const [command, stage = "", commit = ""] =
  typed.length > 0 ? typed : (Bun.env.SSH_ORIGINAL_COMMAND ?? "").split(" ");

const instance = (release: string, name: string) =>
  `${stage}-${release}-${name}`;
const unit = (id: string) => `rechop-${scope}@${id}.service`;
const socket = (id: string) => `${RUN}/${id}/http.sock`;
const link = (name: string) => `${LINKS}/${stage}/${name}.sock`;
const home = (release: string) => `${RELEASES}/${stage}/${release}`;
const hasSite = (release: string) =>
  Bun.file(`${home(release)}/${FOLDERS.site}/server`).exists();

const names = async (folder: string) => {
  try {
    return (await readdir(folder)).toSorted();
  } catch {
    return [];
  }
};

const instances = async (prefix: string) =>
  (await names(ENVS))
    .filter((file) => file.startsWith(`${prefix}-`) && file.endsWith(".env"))
    .map((file) => file.slice(0, -".env".length));

const target = async (name: string) =>
  (await names(`${LINKS}/${stage}`)).includes(`${name}.sock`)
    ? await readlink(link(name))
    : undefined;

const currentRelease = async () =>
  (await target("app"))
    ?.slice(`${RUN}/${stage}-`.length)
    .replace(APP_SOCKET, "");

const quoted = ([name, value]: [string, string]) =>
  `${name}="${value.replaceAll(/["$\\`]/gu, String.raw`\$&`)}"`;

const writeSecret = (path: string, content: string) =>
  writeFile(path, content, { mode: 0o600 });

const sharedSecrets = `/etc/${gateway}`;
const gatewaySecret = () => `${sharedSecrets}/${stage}.secret`;

const shareSecret = async (secret: string) => {
  const path = gatewaySecret();
  const next = `${path}.next`;
  await mkdir(sharedSecrets, { recursive: true });
  await chmod(sharedSecrets, 0o700);
  await rm(next, { force: true });
  await writeFile(next, secret, { mode: 0o600 });
  await $`chown ${gateway}:${gateway} ${sharedSecrets} ${next}`;
  await rename(next, path);
};

const proxySecret = async () => {
  const path = `${ENVS}/${stage}.secret`;
  const file = Bun.file(path);
  const previous = (await file.exists()) && (await file.text());
  const secret = previous || crypto.randomUUID().repeat(2);
  if (!previous) {
    await writeSecret(path, secret);
  }
  await shareSecret(secret);
  return secret;
};

const assetList = (release: string) => `${home(release)}/assets.json`;

const listAssets = async (release: string) => {
  const assets = await Promise.all(
    Object.values(FOLDERS).map((folder) =>
      Array.fromAsync(
        new Bun.Glob(`${folder}/client/**`).scan({
          cwd: home(release),
          dot: true,
        }),
      ),
    ),
  );
  await Bun.write(assetList(release), JSON.stringify(assets.flat()));
};

const unpack = async (release: string) => {
  const folder = home(release);
  await mkdir(folder, { recursive: true });
  await chmod(folder, 0o700);
  const tar = Bun.spawn(
    [
      "tar",
      "--extract",
      "--zstd",
      "--no-same-owner",
      "--no-same-permissions",
      "--directory",
      folder,
    ],
    { stdin: "inherit" },
  );
  if ((await tar.exited) !== 0) {
    throw new Refused("the archive on stdin is not readable");
  }
  const links = await $`find ${[folder, ...LINKED]}`.text();
  if (links) {
    throw new Refused("the archive may only hold files and folders");
  }
  const settings = Bun.file(`${folder}/env.json`);
  try {
    return (await settings.json()) as Settings;
  } catch (cause) {
    throw new Refused("the archive has no readable env.json", { cause });
  } finally {
    await rm(`${folder}/env.json`, { force: true });
    await chmod(folder, 0o755);
  }
};

const configure = async (release: string, given: Settings) => {
  const { RECHOP_API_URL, RECHOP_STORE_ID, SITE_URL } = given.shop ?? {};
  if (!(RECHOP_API_URL && RECHOP_STORE_ID)) {
    throw new Refused(
      "env.json names no store for the storefront: shop needs RECHOP_STORE_ID and RECHOP_API_URL",
    );
  }
  const shared = { PROXY_SECRET: await proxySecret(), BEHIND_EDGE: "1" };
  const files: { env: Record<string, string>; name: string }[] = [
    ...apis.map((name) => ({
      name,
      env: {
        ...given.api,
        ...shared,
        NODE_ENV: scope,
        COMMAND: `${home(release)}/server`,
      },
    })),
    {
      name: "app",
      env: {
        ...given.front,
        ...shared,
        NODE_ENV: "production",
        API_URL: "http://api.internal",
        API_SOCKETS: apis.map(link).join(","),
        COMMAND: `${home(release)}/${FOLDERS.app}/server`,
      },
    },
    {
      name: "shop",
      env: {
        RECHOP_API_URL,
        RECHOP_STORE_ID,
        ...(SITE_URL ? { SITE_URL } : {}),
        NODE_ENV: "production",
        COMMAND: `${home(release)}/${FOLDERS.shop}/server`,
      },
    },
  ];
  if (await hasSite(release)) {
    files.push({
      name: "site",
      env: {
        NODE_ENV: "production",
        COMMAND: `${home(release)}/${FOLDERS.site}/server`,
      },
    });
  }
  await Promise.all(
    files.map(({ env, name }) =>
      writeSecret(
        `${ENVS}/${instance(release, name)}.env`,
        `${Object.entries(env).map(quoted).join("\n")}\n`,
      ),
    ),
  );
};

const keepOldAssets = async (from: string, to: string) => {
  const retired = new Date();
  const oldest = retired.getTime() - ASSETS_MS;
  const own = (await Bun.file(assetList(from)).json()) as string[];
  const both = (await hasSite(from)) && (await hasSite(to));
  const folders = Object.values(FOLDERS).filter(
    (folder) => both || folder !== FOLDERS.site,
  );
  await Promise.all(
    own.map((path) => utimes(`${home(from)}/${path}`, retired, retired)),
  );
  await Promise.all(
    folders.map((folder) =>
      cp(`${home(from)}/${folder}/client`, `${home(to)}/${folder}/client`, {
        force: false,
        preserveTimestamps: true,
        recursive: true,
        filter: async (path) => {
          const entry = await stat(path);
          return entry.isDirectory() || entry.mtimeMs > oldest;
        },
      }),
    ),
  );
};

const answers = async (id: string, path: string) => {
  try {
    const response = await fetch(`http://localhost${path}`, {
      signal: AbortSignal.timeout(5000),
      unix: socket(id),
    });
    return response.ok;
  } catch {
    return false;
  }
};

const ready = async (
  id: string,
  path: string,
  until = Date.now() + READY_MS,
): Promise<void> => {
  if (await answers(id, path)) {
    return;
  }
  if (Date.now() > until) {
    await $`journalctl --unit=${unit(id)} --lines=40 --no-pager --output=cat`.nothrow();
    throw new Refused(`${id} does not answer ${path}`);
  }
  await Bun.sleep(250);
  await ready(id, path, until);
};

const point = async (name: string, to: string | undefined) => {
  if (!to) {
    await rm(link(name), { force: true });
    return;
  }
  const next = `${link(name)}.next`;
  await rm(next, { force: true });
  await symlink(to, next);
  await rename(next, link(name));
};

const pointAll = async (moves: (readonly [string, string | undefined])[]) => {
  const settled = await Promise.allSettled(
    moves.map(([name, to]) => point(name, to)),
  );
  const failed = settled.find((move) => move.status === "rejected");
  if (failed?.status === "rejected") {
    throw failed.reason;
  }
};

const stop = async (ids: string[]) => {
  if (ids.length > 0) {
    await $`systemctl disable --now --quiet ${ids.map(unit)}`;
    await $`systemctl reset-failed ${ids.map(unit)}`.quiet().nothrow();
  }
};

const remove = async (release: string) => {
  const ids = await instances(`${stage}-${release}`);
  await stop(ids);
  await Promise.all(ids.map((id) => rm(`${ENVS}/${id}.env`, { force: true })));
  await rm(home(release), { force: true, recursive: true });
};

const activate = async (release: string) => {
  const started = await instances(`${stage}-${release}`);
  const active = new Set(started);
  const fronts = FRONTS.filter((name) => active.has(instance(release, name)));
  const before = await Promise.all(
    [...apis, ...FRONTS].map(
      async (name) => [name, await target(name)] as const,
    ),
  );
  const move = (group: readonly string[]) =>
    pointAll(
      group.map((name) => [name, socket(instance(release, name))] as const),
    );
  try {
    await $`systemctl enable --now --quiet ${started.map(unit)}`;
    await Promise.all([
      ...apis.map((name) => ready(instance(release, name), "/health")),
      ...fronts.map((name) =>
        ready(instance(release, name), "/_furin/health/ready"),
      ),
    ]);
    await mkdir(`${LINKS}/${stage}`, { recursive: true });
    await move(apis);
    await move(fronts);
    if (!fronts.includes("site")) {
      await point("site", undefined);
    }
  } catch (error) {
    await Promise.allSettled(before.map(([name, to]) => point(name, to)));
    await stop(started);
    throw error;
  }
  await stop((await instances(stage)).filter((id) => !active.has(id)));
};

const check = async () => {
  const previews = (await names(RELEASES)).filter((name) =>
    SCOPES.preview.stage.test(name),
  );
  if (
    scope === "preview" &&
    !previews.includes(stage) &&
    previews.length >= MAX_PREVIEWS
  ) {
    throw new Refused(
      `${previews.join(", ")} already run: close one of these pull requests, or run "down" on it`,
    );
  }
};

const up = async () => {
  if (!COMMIT.test(commit)) {
    throw new Refused("up needs a full commit hash");
  }
  await check();
  const previous = await currentRelease();
  const interrupted = (await names(`${RELEASES}/${stage}`)).filter(
    (name) => name > (previous ?? ""),
  );
  if (previous && interrupted.length > 0) {
    const serving = new Set(await instances(`${stage}-${previous}`));
    await pointAll(
      [...apis, ...FRONTS].flatMap((name) => {
        const id = instance(previous, name);
        return serving.has(id) ? [[name, socket(id)] as const] : [];
      }),
    );
  }
  await Promise.all(interrupted.map(remove));
  const release = `${Date.now().toString(36)}-${commit.slice(0, 8)}`;
  try {
    const settings = await unpack(release);
    await listAssets(release);
    await configure(release, settings);
    if (previous) {
      await keepOldAssets(previous, release);
    }
    await activate(release);
  } catch (error) {
    if ((await currentRelease()) !== release) {
      await remove(release);
    }
    throw error;
  }
  const old = (await names(`${RELEASES}/${stage}`)).slice(0, -kept);
  await Promise.all(old.map(remove));
  console.log(`✓ ${stage} runs ${release}`);
};

const rollback = async () => {
  const current = await currentRelease();
  const previous = (await names(`${RELEASES}/${stage}`)).findLast(
    (release) => release < (current ?? ""),
  );
  if (!(current && previous)) {
    throw new Refused(`${stage} has no release before ${current ?? "any"}`);
  }
  await keepOldAssets(current, previous);
  await activate(previous);
  await remove(current);
  console.log(`✓ ${stage} runs ${previous} again`);
};

const down = async () => {
  await Promise.all((await names(`${RELEASES}/${stage}`)).map(remove));
  await Promise.all(
    [
      `${RELEASES}/${stage}`,
      `${LINKS}/${stage}`,
      `${ENVS}/${stage}.secret`,
      gatewaySecret(),
    ].map((path) => rm(path, { force: true, recursive: true })),
  );
  console.log(`✓ ${stage} is gone`);
};

const status = async () => {
  await $`systemctl list-units --all --no-legend --plain ${`rechop-${scope}@*`}`;
};

const commands: Record<string, () => Promise<void>> = {
  check,
  up,
  rollback,
  down,
};
try {
  const run = commands[command ?? ""];
  if (command === "status") {
    await status();
  } else if (run && allowed.test(stage)) {
    await run();
  } else {
    throw new Refused(USAGE);
  }
} catch (error) {
  console.error(error instanceof Refused ? `✗ ${error.message}` : error);
  process.exit(1);
}
