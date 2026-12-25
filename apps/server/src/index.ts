import { rm } from "node:fs/promises";

import { repeatPurgesNow } from "@rechop/server/lib/cdn";
import { db } from "@rechop/server/lib/db";
import { deployed, env } from "@rechop/server/lib/env";
import { flushLogs } from "@rechop/server/lib/observability/evlog";
import {
  instrumentation,
  stopTelemetry,
} from "@rechop/server/lib/observability/telemetry";
import { aiRouter } from "@rechop/server/modules/mcp";
import { sweep } from "@rechop/server/modules/orders/sweep";
import { corsPlugin } from "@rechop/server/plugins/cors.plugin";
import { Elysia, setFileTypeDetector } from "elysia";
import { fileTypeFromBlob } from "file-type";

import { organizationTable } from "../drizzle/schema";
import { api } from "./api";
import { authHandler } from "./plugins/auth.plugin.tsx";
import { loggerPlugin } from "./plugins/logger.plugin";
import { openApiConfig, openApiLogin } from "./plugins/openapi.plugin.ts";
import { publicDocs } from "./plugins/public-docs.plugin.ts";

const UNLISTED_MS = 1000;
const DRAIN_MS = 30_000;
const SILENCE_SECONDS = 120;

setFileTypeDetector(fileTypeFromBlob);

export { api } from "./api";
api.compile();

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
  .use(publicDocs(api))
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

if (deployed) {
  sweep();
}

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
