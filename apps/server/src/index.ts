import { rm } from "node:fs/promises";

import { repeatPurgesNow } from "@rechop/server/lib/cdn";
import { db } from "@rechop/server/lib/db";
import { env } from "@rechop/server/lib/env";
import { flushLogs } from "@rechop/server/lib/observability/evlog";
import {
  instrumentation,
  stopTelemetry,
} from "@rechop/server/lib/observability/telemetry";
import { accountRouter } from "@rechop/server/modules/account";
import { cartRouter } from "@rechop/server/modules/carts";
import { categoryRouter } from "@rechop/server/modules/categories";
import { collectionRouter } from "@rechop/server/modules/collections";
import { customerRouter } from "@rechop/server/modules/customers";
import { discountRouter } from "@rechop/server/modules/discounts";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import { localeRouter } from "@rechop/server/modules/locales";
import {
  locationRouter,
  stockPoolRouter,
} from "@rechop/server/modules/locations";
import { aiRouter } from "@rechop/server/modules/mcp";
import { ordersRouter, storeOrdersRouter } from "@rechop/server/modules/orders";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { paymentRouter } from "@rechop/server/modules/payments";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import { corsPlugin } from "@rechop/server/plugins/cors.plugin";
import { Elysia, setFileTypeDetector } from "elysia";
import { fileTypeFromBlob } from "file-type";

import { organizationTable } from "../drizzle/schema";
import { authHandler } from "./plugins/auth.plugin.tsx";
import { loggerPlugin } from "./plugins/logger.plugin";
import { openApiConfig, openApiLogin } from "./plugins/openapi.plugin.ts";

const UNLISTED_MS = 1000;
const DRAIN_MS = 30_000;
const SILENCE_SECONDS = 120;

setFileTypeDetector(fileTypeFromBlob);

export const api = new Elysia({
  name: "api",
  normalize: false,
  allowUnsafeValidationDetails: true,
})
  .use(localeRouter)
  .use(categoryRouter)
  .use(collectionRouter)
  .use(productsRouter)
  .use(inventoryRouter)
  .use(discountRouter)
  .use(ordersRouter)
  .use(storeOrdersRouter)
  .use(customerRouter)
  .use(accountRouter)
  .use(organizationRouter)
  .use(paymentRouter)
  .use(locationRouter)
  .use(stockPoolRouter)
  .use(storeRouter)
  .use(cartRouter);

export const app = new Elysia({
  name: "app",
  precompile: true,
  normalize: false,
  allowUnsafeValidationDetails: true,
  serve: { idleTimeout: SILENCE_SECONDS },
})
  .use(instrumentation)
  .use(loggerPlugin)
  .use(corsPlugin)
  .mount(authHandler)
  .use(openApiConfig)
  .use(openApiLogin)
  .use(aiRouter(api))
  .get("/health", { detail: { hide: true } }, async () => {
    await db
      .select({ id: organizationTable.id })
      .from(organizationTable)
      .limit(1);
    return "ok";
  })
  .use(api)
  .listen(env.SOCKET_PATH ? { unix: env.SOCKET_PATH } : env.PORT);

console.log(
  `🦊 Elysia is running at ${env.SOCKET_PATH ?? `${app.server?.hostname}:${app.server?.port}`}`,
);

process.once("SIGTERM", async () => {
  if (env.SOCKET_PATH) {
    await rm(env.SOCKET_PATH, { force: true });
    await Bun.sleep(UNLISTED_MS);
  }
  await Promise.race([app.stop(), Bun.sleep(DRAIN_MS)]);
  await repeatPurgesNow();
  await Promise.allSettled([flushLogs(), stopTelemetry()]);
  process.exit(0);
});

export type App = typeof app;
