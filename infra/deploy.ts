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
const FOLDERS = { shop: "storefront", app: "dashboard" } as const;
const FRONTS = ["shop", "app"] as const;
const SCOPES = {
  production: { stage: /^production$/u, apis: ["api-1", "api-2"], kept: 3 },
  preview: { stage: /^pr-\d{1,6}$/u, apis: ["api-1"], kept: 1 },
};
const USAGE = `rechop-deploy <production|preview> <command>
  status                    what runs, per stage
  check <stage>             fails when the server has no room for it
  up <stage> <commit>       starts the release read from stdin, then stops the old one
  rollback <stage>          goes back to the release before the current one, and removes that one
  down <stage>              removes the stage`;

type Settings = Record<"api" | "front", Record<string, string>>;

class Refused extends Error {}

const [scope = "", ...typed] = process.argv.slice(2);
if (!(scope === "production" || scope === "preview")) {
  console.error(USAGE);
  process.exit(2);
}
const { apis, kept, stage: allowed } = SCOPES[scope];
const [command, stage = "", commit = ""] =
  typed.length > 0 ? typed : (Bun.env.SSH_ORIGINAL_COMMAND ?? "").split(" ");

const instance = (release: string, name: string) =>
  `${stage}-${release}-${name}`;
const unit = (id: string) => `rechop-${scope}@${id}.service`;
const socket = (id: string) => `${RUN}/${id}/http.sock`;
const link = (name: string) => `${LINKS}/${stage}/${name}.sock`;
const home = (release: string) => `${RELEASES}/${stage}/${release}`;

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
  Bun.write(path, content, { mode: 0o600 });

const proxySecret = async () => {
  const path = `${ENVS}/${stage}.secret`;
  const file = Bun.file(path);
  if (await file.exists()) {
    return await file.text();
  }
  const secret = crypto.randomUUID().repeat(2);
  await writeSecret(path, secret);
  return secret;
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
  const shared = { PROXY_SECRET: await proxySecret(), BEHIND_EDGE: "1" };
  const files = [
    ...apis.map((name) => ({
      name,
      env: {
        ...given.api,
        ...shared,
        NODE_ENV: scope,
        STOREFRONT_SOCKET: link("shop"),
        COMMAND: `${home(release)}/server`,
      },
    })),
    ...FRONTS.map((name) => ({
      name,
      env: {
        ...given.front,
        ...shared,
        NODE_ENV: "production",
        API_URL: "http://api.internal",
        API_SOCKETS: apis.map(link).join(","),
        COMMAND: `/usr/local/bin/bun ${home(release)}/${FOLDERS[name]}/server.js`,
      },
    })),
  ];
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
  const oldest = Date.now() - ASSETS_MS;
  await Promise.all(
    Object.values(FOLDERS).map((folder) =>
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
  const before = await Promise.all(
    [...apis, ...FRONTS].map(
      async (name) => [name, await target(name)] as const,
    ),
  );
  const move = (name: string) => point(name, socket(instance(release, name)));
  try {
    await $`systemctl enable --now --quiet ${started.map(unit)}`;
    await Promise.all([
      ...apis.map((name) => ready(instance(release, name), "/health")),
      ...FRONTS.map((name) =>
        ready(instance(release, name), "/_furin/health/ready"),
      ),
    ]);
    await mkdir(`${LINKS}/${stage}`, { recursive: true });
    await Promise.all(apis.map(move));
    await Promise.all(FRONTS.map(move));
  } catch (error) {
    await Promise.allSettled(before.map(([name, to]) => point(name, to)));
    await stop(started);
    throw error;
  }
  const active = new Set(started);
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
  await Promise.all(interrupted.map(remove));
  const release = `${Date.now().toString(36)}-${commit.slice(0, 8)}`;
  try {
    await configure(release, await unpack(release));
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
