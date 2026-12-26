import "./env";
import { pathToFileURL } from "node:url";

import { SQL } from "bun";
import { setFileTypeDetector } from "elysia";
import { fileTypeFromBlob } from "file-type";

import { createTestDatabase } from "../utils/db-manager";
import { openTestPayments, serveShopHosts, setPlan } from "../utils/stores";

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
Bun.env.STRIPE_CONNECT_WEBHOOK_SECRET = "whsec_dummy";

const baseUrl = Bun.env.DATABASE_URL;
if (!baseUrl) {
  throw new Error("DATABASE_URL is not defined (apps/server/.env)");
}

const adminUrl = new URL(baseUrl);
adminUrl.pathname = "/postgres";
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
const admin = new SQL(adminUrl.toString(), { max: 1 });
const databases: { name: string }[] =
  await admin`SELECT datname AS name FROM pg_database`;
const dead = databases.filter(({ name }) => {
  const pid = OWNED.exec(name)?.groups?.pid;
  return pid !== undefined && !isRunning(Number(pid));
});
await Promise.all(dead.map(({ name }) => admin.unsafe(dropDatabase(name))));
await admin.close();

export const testDb = await createTestDatabase(`tear_${process.pid}`);
const psql = Bun.which("psql");
process.on("exit", () => {
  if (psql) {
    const drop = dropDatabase(testDb.databaseName);
    Bun.spawnSync([psql, adminUrl.toString(), "-qc", drop], {
      stderr: "ignore",
    });
  }
});
export const spiceWorldStoreId = await serveShopHosts(testDb);
await openTestPayments(testDb, testDb.shopOrganizationId);
await setPlan(testDb, testDb.shopOrganizationId, "MAX");

const { mockStripe, mockUtapi } = await import("../utils/helper");
const { stripeClient } = await import("@rechop/server/lib/stripe");
const mock = await mockStripe();
const beforeRetrieve = new Map<string, () => Promise<unknown>>();
const { sessions } = stripeClient.checkout;
const { retrieve } = sessions;
Object.assign(sessions, {
  retrieve: async (...args: Parameters<typeof retrieve>) => {
    await beforeRetrieve.get(args[0])?.();
    return await retrieve.apply(sessions, args);
  },
});
export const stripe = { ...mock, beforeRetrieve };
await mockUtapi();
