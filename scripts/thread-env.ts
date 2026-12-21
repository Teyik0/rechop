import { existsSync } from "node:fs";
import { lstat, mkdir, rm, unlink } from "node:fs/promises";
import { createServer } from "node:net";
import { dirname } from "node:path";

import { $ } from "bun";

const USAGE = `bun scripts/thread-env.ts <up|stop|down|status> [--copy-dev]

  up              start this worktree's own Postgres, point apps/server/.env at it, apply the migrations
  up --copy-dev   same, filled with a copy of the shared dev database instead of an empty schema
  stop            stop it and keep its data
  down            stop it and delete its data
  status          print its URL, or nothing when it is not running`;

const FIRST_PORT = 5440;
const DATABASE = "rechop";
const SUPERUSER = "rechop";
const APP_ROLE = "rechop_app";
const NEW_TABLES_REACH_APP_ROLE = `
  alter default privileges in schema public grant select, insert, update, delete on tables to ${APP_ROLE};
  alter default privileges in schema public grant usage, select on sequences to ${APP_ROLE};
`;
const START_ATTEMPTS = 5;
const SERVER_OPTIONS = [
  "-c max_connections=300",
  "-c fsync=off",
  "-c synchronous_commit=off",
  "-c full_page_writes=off",
  "-c listen_addresses=127.0.0.1",
  "-c unix_socket_directories=''",
].join(" ");
const DATABASE_URL_LINE = /^DATABASE_URL=.*$/mu;
const BREW_POSTGRES = /postgresql@(?<major>\d+)/u;
const LOCALE_ENV = { LANG: "en_US.UTF-8", LC_ALL: "en_US.UTF-8" };

const worktree = (await $`git rev-parse --show-toplevel`.text()).trim();
const mainCheckout = dirname(
  (
    await $`git rev-parse --path-format=absolute --git-common-dir`.text()
  ).trim(),
);
const stateDir = `${worktree}/.thread-env`;
const dataDir = `${stateDir}/pg`;
const portFile = `${stateDir}/port`;
const logFile = `${stateDir}/postgres.log`;
const bin = await postgresBin();

const [command, ...flags] = Bun.argv.slice(2);
switch (command) {
  case "up":
    await up(flags.includes("--copy-dev"));
    break;
  case "stop":
    await stop();
    break;
  case "down":
    await stop();
    await rm(stateDir, { recursive: true, force: true });
    console.log(
      "Deleted. apps/server/.env still points at it: run `up` again before the next test run.",
    );
    break;
  case "status":
    await status();
    break;
  default:
    console.error(USAGE);
    process.exit(1);
}

async function up(copyDev: boolean) {
  if (worktree === mainCheckout) {
    throw new Error(
      "The main checkout keeps the shared dev database. Run this from a worktree.",
    );
  }
  if ((await isRunning()) && !existsSync(portFile)) {
    await stop();
  }
  const port = (await runningPort()) ?? (await start());
  const url = databaseUrl(port);
  await ensureDatabase(port);
  await writeEnvFiles(url);
  if (copyDev) {
    await copyDevDatabase(url);
  }
  await $`bun run db:migrate`
    .cwd(`${worktree}/apps/server`)
    .env({ ...process.env, DATABASE_URL: url })
    .quiet();
  if (copyDev) {
    await $`${bin}/psql ${url} -qc analyze`.quiet();
  }
  console.log(`DATABASE_URL=${url}`);
}

async function start() {
  await mkdir(stateDir, { recursive: true });
  if (!existsSync(dataDir)) {
    await $`${bin}/initdb -D ${dataDir} -U ${SUPERUSER} --auth=trust --encoding=UTF8`
      .env({ ...process.env, ...LOCALE_ENV })
      .quiet();
  }
  const taken = new Set<number>();
  for (let attempt = 0; attempt < START_ATTEMPTS; attempt += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: another worktree may bind the port between the probe and the start, so each attempt waits for the previous one
    const port = await freePort(taken);
    const started =
      await $`${bin}/pg_ctl -D ${dataDir} -l ${logFile} -w -o ${`-p ${port} ${SERVER_OPTIONS}`} start`
        .env({ ...process.env, ...LOCALE_ENV })
        .nothrow()
        .quiet();
    if (started.exitCode === 0) {
      await Bun.write(portFile, String(port));
      return port;
    }
    taken.add(port);
  }
  throw new Error(`Postgres did not start, see ${logFile}`);
}

async function ensureDatabase(port: number) {
  const exists =
    await $`${bin}/psql ${databaseUrl(port, "postgres")} -tAc ${`select 1 from pg_database where datname = '${DATABASE}'`}`.text();
  if (exists.trim() !== "1") {
    await $`${bin}/createdb -h 127.0.0.1 -p ${port} -U ${SUPERUSER} ${DATABASE}`.quiet();
  }
}

async function stop() {
  if (await isRunning()) {
    await $`${bin}/pg_ctl -D ${dataDir} -m fast -w stop`.quiet();
  }
}

async function status() {
  const port = await runningPort();
  if (port) {
    console.log(`DATABASE_URL=${databaseUrl(port)}`);
  }
}

async function isRunning() {
  if (!existsSync(dataDir)) {
    return false;
  }
  const { exitCode } = await $`${bin}/pg_ctl -D ${dataDir} status`
    .nothrow()
    .quiet();
  return exitCode === 0;
}

async function runningPort() {
  if (!((await isRunning()) && existsSync(portFile))) {
    return null;
  }
  return Number(await Bun.file(portFile).text());
}

async function writeEnvFiles(url: string) {
  const serverEnv = `${worktree}/apps/server/.env`;
  const source = existsSync(serverEnv)
    ? serverEnv
    : `${mainCheckout}/apps/server/.env`;
  const text = existsSync(source) ? await Bun.file(source).text() : "";
  const line = `DATABASE_URL="${url}"`;
  if (existsSync(serverEnv) && (await lstat(serverEnv)).isSymbolicLink()) {
    await unlink(serverEnv);
  }
  await Bun.write(
    serverEnv,
    DATABASE_URL_LINE.test(text)
      ? text.replace(DATABASE_URL_LINE, line)
      : `${text}\n${line}\n`,
  );
  await Promise.all(
    ["dashboard", "storefront"].map(async (app) => {
      const target = `${worktree}/apps/${app}/.env`;
      const main = `${mainCheckout}/apps/${app}/.env`;
      if (!existsSync(target) && existsSync(main)) {
        await Bun.write(target, Bun.file(main));
      }
    }),
  );
}

async function copyDevDatabase(url: string) {
  const devEnv = await Bun.file(`${mainCheckout}/apps/server/.env`).text();
  const devUrl = devEnv
    .match(DATABASE_URL_LINE)?.[0]
    .slice("DATABASE_URL=".length)
    .split(" #")[0]
    .replaceAll('"', "")
    .trim();
  if (!devUrl) {
    throw new Error("No DATABASE_URL in the main checkout's apps/server/.env");
  }
  const devRole = new URL(devUrl).username;
  const roles = [APP_ROLE, devRole].filter(Boolean);
  const dump = `${stateDir}/dev.sql`;
  try {
    await $`${bin}/pg_dump --no-owner --file=${dump} ${devUrl}`;
    await $`${bin}/psql ${url} -v ON_ERROR_STOP=1 -qc ${`drop schema if exists public cascade; drop schema if exists drizzle cascade; create schema public; ${roles.map((role) => `do $$ begin create role "${role}" nologin; exception when duplicate_object then null; end $$;`).join(" ")}`}`.quiet();
    await $`${bin}/psql ${url} -v ON_ERROR_STOP=1 --single-transaction -q --file=${dump}`.quiet();
    await $`${bin}/psql ${url} -v ON_ERROR_STOP=1 -qc ${NEW_TABLES_REACH_APP_ROLE}`.quiet();
  } finally {
    await rm(dump, { force: true });
  }
}

function databaseUrl(port: number, database = DATABASE) {
  return `postgres://${SUPERUSER}@127.0.0.1:${port}/${database}`;
}

async function freePort(taken: Set<number>) {
  const candidates = Array.from(
    { length: 100 },
    (_, i) => FIRST_PORT + i,
  ).filter((candidate) => !taken.has(candidate));
  const free = await Promise.all(candidates.map(isFree));
  const port = candidates.find((_, i) => free[i]);
  if (!port) {
    throw new Error(`No free port from ${FIRST_PORT}`);
  }
  return port;
}

function isFree(port: number) {
  const { promise, resolve } = Promise.withResolvers<boolean>();
  const probe = createServer();
  probe.once("error", () => resolve(false));
  probe.once("listening", () => probe.close(() => resolve(true)));
  probe.listen(port, "127.0.0.1");
  return promise;
}

async function postgresBin() {
  const onPath = Bun.which("postgres");
  if (onPath) {
    return dirname(onPath);
  }
  const brew = (await $`brew --prefix`.nothrow().quiet().text()).trim();
  const installs = [
    ...new Bun.Glob("postgresql@*/bin/postgres").scanSync({
      cwd: `${brew}/opt`,
      followSymlinks: true,
    }),
  ]
    .map((path) => `${brew}/opt/${dirname(path)}`)
    .sort((a, b) => versionOf(b) - versionOf(a));
  if (!installs[0]) {
    throw new Error(
      "Postgres server binaries not found: brew install postgresql@18",
    );
  }
  return installs[0];
}

function versionOf(path: string) {
  return Number(path.match(BREW_POSTGRES)?.groups?.major ?? 0);
}
