import "./env";
import { pathToFileURL } from "node:url";

import { setFileTypeDetector } from "elysia";
import { fileTypeFromBlob } from "file-type";

import { createTestDatabase } from "../utils/db-manager";
import { serveShopHosts, shopPriceListId } from "../utils/stores";

const mbtEntry = Bun.resolveSync("@anomaly/tear/mbt", import.meta.dir);
const { releaseBoot } = await import(
  pathToFileURL(new URL("./host-boot.js", pathToFileURL(mbtEntry)).pathname)
    .href
);
// Bun.SQL must be the real class when the server loads: catchConstraints checks instanceof.
// Releasing also restores fetch, so the third-party stand-ins patch it only after.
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

export const testDb = await createTestDatabase("tear");
export const spiceWorldStoreId = await serveShopHosts(testDb);
export const spiceWorldPriceListId = await shopPriceListId(
  testDb,
  spiceWorldStoreId,
);

const { mockStripe, mockUtapi } = await import("../utils/helper");
export const stripe = await mockStripe();
export const utapi = await mockUtapi();

const adminUrl = new URL(baseUrl);
adminUrl.pathname = "/postgres";
process.on("exit", () => {
  Bun.spawnSync(
    [
      "psql",
      adminUrl.toString(),
      "-q",
      "-c",
      `DROP DATABASE IF EXISTS "${testDb.databaseName}" WITH (FORCE)`,
    ],
    { stdout: "ignore", stderr: "ignore" },
  );
});
