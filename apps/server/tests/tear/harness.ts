import "./env";
import { pathToFileURL } from "node:url";

import { setFileTypeDetector } from "elysia";
import { fileTypeFromBlob } from "file-type";

import { createTestDatabase } from "../utils/db-manager";
import { serveShopHosts } from "../utils/stores";

const mbtEntry = Bun.resolveSync("@anomaly/tear/mbt", import.meta.dir);
const { releaseBoot } = await import(
  pathToFileURL(new URL("./host-boot.js", pathToFileURL(mbtEntry)).pathname)
    .href
);
releaseBoot();
await import("../utils/storefront");
await import("../utils/address-validation");
await import("../utils/auth-services");

setFileTypeDetector(fileTypeFromBlob);
Bun.env.STRIPE_SECRET_KEY = "sk_test_dummy";
Bun.env.STRIPE_WEBHOOK_SECRET = "whsec_dummy";

const baseUrl = Bun.env.DATABASE_URL;
if (!baseUrl) {
  throw new Error("DATABASE_URL is not defined (apps/server/.env)");
}

const adminUrl = new URL(baseUrl);
adminUrl.pathname = "/postgres";
const psql = (...statements: string[]) =>
  Bun.spawnSync(
    [
      "psql",
      adminUrl.toString(),
      "-qAt",
      ...statements.flatMap((statement) => ["-c", statement]),
    ],
    { stderr: "ignore" },
  ).stdout.toString();
const dropDatabase = (name: string) =>
  `DROP DATABASE IF EXISTS "${name}" WITH (FORCE)`;

const OWNED = /^test_tear_(?<pid>\d+)_[0-9a-f]{8}$/u;
const isRunning = (pid: number) => {
  try {
    return process.kill(pid, 0);
  } catch {
    return false;
  }
};
const dead = psql("SELECT datname FROM pg_database")
  .split("\n")
  .filter((name) => {
    const pid = OWNED.exec(name)?.groups?.pid;
    return pid !== undefined && !isRunning(Number(pid));
  });
if (dead.length) {
  psql(...dead.map(dropDatabase));
}

export const testDb = await createTestDatabase(`tear_${process.pid}`);
process.on("exit", () => {
  psql(dropDatabase(testDb.databaseName));
});
export const spiceWorldStoreId = await serveShopHosts(testDb);

const { mockStripe, mockUtapi } = await import("../utils/helper");
const { stripeClient } = await import("@rechop/server/lib/stripe");
const mock = await mockStripe();
const beforeRetrieve = new Map<string, () => Promise<unknown>>();
const { sessions } = stripeClient.checkout;
const { retrieve } = sessions;
Object.assign(sessions, {
  retrieve: async (id: string) => {
    await beforeRetrieve.get(id)?.();
    return await retrieve.call(sessions, id);
  },
});
export const stripe = { ...mock, beforeRetrieve };
await mockUtapi();
