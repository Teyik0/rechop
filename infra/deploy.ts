import {
  chmod,
  cp,
  mkdir,
  readdir,
  readlink,
  rename,
  rm,
  stat,
  statfs,
  symlink,
  utimes,
  writeFile,
} from "node:fs/promises";
import { basename, dirname } from "node:path";

import { $ } from "bun";

const READY_MS = 60_000;
const ASSETS_MS = 7 * 24 * 60 * 60 * 1000;
const MAX_PREVIEWS = 4;
const SITE_FREE_BYTES = 2 * 1024 ** 3;
const SITE_BYTES = 1024 ** 3;
const UNPACK_SITE = `set -o pipefail
zstd --decompress --stdout | head --bytes=${SITE_BYTES} | "$@"`;
const SITE = /^site-(?<name>[a-z][a-z0-9-]{0,18})$/u;
const SETTING = /^[A-Z][A-Z0-9_]*$/u;
const COMMIT = /^[0-9a-f]{40}$/u;
const LINKED = "! -type d ( ! -type f -o -links +1 )".split(" ");
const FOLDERS = {
  shop: "storefront",
  app: "dashboard",
  site: "landing",
} as const;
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
const USAGE = `rechop-deploy <production|preview|site-<name>> <command>
  status                    what runs, per stage
  check <stage>             fails when the server has no room for it
  up <stage> <commit>       starts the release read from stdin, then stops the old one
  rollback <stage>          goes back to the release before the current one, and removes that one
  down <stage>              removes the stage, except the one of a site`;

type Settings = Record<"api" | "front", Record<string, string>>;

interface Process {
  env: Record<string, string>;
  name: string;
}

class Refused extends Error {}

const settingsOf = (name: string) => {
  if (name === "production" || name === "preview") {
    return {
      ...SCOPES[name],
      assets: Object.values(FOLDERS).map((folder) => `${folder}/client`),
      envs: "/etc/rechop",
      fronts: ["shop", "app", "site"],
      lead: "app",
      links: "/var/lib/rechop",
      releases: "/opt/rechop/releases",
      run: "/run/rechop",
    };
  }
  const site = SITE.exec(name)?.groups?.name;
  if (!site) {
    console.error(USAGE);
    process.exit(2);
  }
  return {
    apis: [],
    assets: ["site/client", "site/client-admin"],
    envs: `/etc/rechop-sites/${site}`,
    fronts: ["site"],
    gateway: undefined,
    kept: 3,
    lead: "site",
    links: "/var/lib/rechop-sites",
    releases: "/opt/rechop-sites",
    run: "/run/rechop-sites",
    stage: new RegExp(`^${site}$`, "u"),
  };
};

const [scope = "", ...typed] = process.argv.slice(2);
const {
  apis,
  assets: ASSETS,
  envs: ENVS,
  fronts: FRONTS,
  gateway,
  kept,
  lead,
  links: LINKS,
  releases: RELEASES,
  run: RUN,
  stage: allowed,
} = settingsOf(scope);
const isSite = SITE.test(scope);
const [command, stage = "", commit = ""] =
  typed.length > 0 ? typed : (Bun.env.SSH_ORIGINAL_COMMAND ?? "").split(" ");

const instance = (release: string, name: string) =>
  `${stage}-${release}-${name}`;
const unit = (id: string) => `rechop-${scope}@${id}.service`;
const socket = (id: string) => `${RUN}/${id}/http.sock`;
const link = (name: string) => `${LINKS}/${stage}/${name}.sock`;
const home = (release: string) => `${RELEASES}/${stage}/${release}`;
const hasServer = (release: string, folder: string) =>
  Bun.file(`${home(release)}/${folder}/server`).exists();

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
  (await target(lead))
    ?.slice(`${RUN}/${stage}-`.length)
    .replace(`-${lead}/http.sock`, "");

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
    ASSETS.map((folder) =>
      Array.fromAsync(
        new Bun.Glob(`${folder}/**`).scan({
          cwd: home(release),
          dot: true,
        }),
      ),
    ),
  );
  await Bun.write(assetList(release), JSON.stringify(assets.flat()));
};

const unpack = async (release: string): Promise<unknown> => {
  const folder = home(release);
  await mkdir(folder, { recursive: true });
  await chmod(folder, 0o700);
  const extract = [
    "tar",
    "--extract",
    "--no-same-owner",
    "--no-same-permissions",
    "--directory",
    folder,
  ];
  const tar = Bun.spawn(
    isSite
      ? ["bash", "-c", UNPACK_SITE, "bash", ...extract]
      : [...extract, "--zstd"],
    { stdin: "inherit" },
  );
  if ((await tar.exited) !== 0) {
    throw new Refused(
      isSite
        ? "the archive on stdin is not readable, or holds more than 1 GB"
        : "the archive on stdin is not readable",
    );
  }
  const links = await $`find ${[folder, ...LINKED]}`.text();
  if (links) {
    throw new Refused("the archive may only hold files and folders");
  }
  const settings = Bun.file(`${folder}/env.json`);
  try {
    return await settings.json();
  } catch (cause) {
    throw new Refused("the archive has no readable env.json", { cause });
  } finally {
    await rm(`${folder}/env.json`, { force: true });
    await chmod(folder, 0o755);
  }
};

const siteProcesses = async (
  release: string,
  given: unknown,
): Promise<Process[]> => {
  if (!(await hasServer(release, "site"))) {
    throw new Refused("the archive has no site/server");
  }
  const settings = Object.entries(given ?? {});
  if (
    !settings.every(
      ([name, value]) => SETTING.test(name) && typeof value === "string",
    )
  ) {
    throw new Refused("env.json must be one flat object of strings");
  }
  return [
    {
      name: "site",
      env: {
        ...Object.fromEntries(settings),
        NODE_ENV: "production",
        SOCKET_PATH: socket(instance(release, "site")),
        COMMAND: `${home(release)}/site/server`,
      },
    },
  ];
};

const rechopProcesses = async (
  release: string,
  given: Settings,
): Promise<Process[]> => {
  const { RECHOP_API_URL, RECHOP_STORE_ID, SITE_URL, ...dashboard } =
    given.front;
  if (!(RECHOP_API_URL && RECHOP_STORE_ID)) {
    throw new Refused(
      "env.json names no store for the storefront: front needs RECHOP_STORE_ID and RECHOP_API_URL",
    );
  }
  const shared = { PROXY_SECRET: await proxySecret(), BEHIND_EDGE: "1" };
  const processes: Process[] = [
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
        ...dashboard,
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
  if (await hasServer(release, FOLDERS.site)) {
    processes.push({
      name: "site",
      env: {
        NODE_ENV: "production",
        COMMAND: `${home(release)}/${FOLDERS.site}/server`,
      },
    });
  }
  return processes;
};

const configure = async (release: string, given: unknown) => {
  const processes = isSite
    ? await siteProcesses(release, given)
    : await rechopProcesses(release, given as Settings);
  await Promise.all(
    processes.map(({ env, name }) =>
      writeSecret(
        `${ENVS}/${instance(release, name)}.env`,
        `${Object.entries(env).map(quoted).join("\n")}\n`,
      ),
    ),
  );
};

const assetsOf = async (release: string) => {
  const found = await Promise.all(
    ASSETS.map(async (path) =>
      (await names(`${home(release)}/${dirname(path)}`)).includes(
        basename(path),
      )
        ? [path]
        : [],
    ),
  );
  return found.flat();
};

const keepOldAssets = async (from: string, to: string) => {
  const retired = new Date();
  const oldest = retired.getTime() - ASSETS_MS;
  const own = (await Bun.file(assetList(from)).json()) as string[];
  const [before, after] = await Promise.all([assetsOf(from), assetsOf(to)]);
  const folders = before.filter((folder) => after.includes(folder));
  await Promise.all(
    own.map((path) => utimes(`${home(from)}/${path}`, retired, retired)),
  );
  await Promise.all(
    folders.map((folder) =>
      cp(`${home(from)}/${folder}`, `${home(to)}/${folder}`, {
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
      redirect: "manual",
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
  if (isSite) {
    const { bavail, bsize } = await statfs(RELEASES);
    if (bavail * bsize < SITE_FREE_BYTES) {
      throw new Refused("the server has less than 2 GB of free disk");
    }
    return;
  }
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
  ...(isSite ? {} : { down }),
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
