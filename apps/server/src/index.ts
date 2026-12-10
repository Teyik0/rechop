import "@spice-world/server/lib/env";
import "@spice-world/server/lib/telemetry";
import { opentelemetry } from "@elysia/opentelemetry";
import { sync } from "@spice-world/server/lib/sync";
import { SERVICE_NAME } from "@spice-world/server/lib/telemetry";
import { cartRouter } from "@spice-world/server/modules/carts";
import { categoryRouter } from "@spice-world/server/modules/categories";
import { collectionRouter } from "@spice-world/server/modules/collections";
import { discountRouter } from "@spice-world/server/modules/discounts";
import { inventoryRouter } from "@spice-world/server/modules/inventories";
import { localeRouter } from "@spice-world/server/modules/locales";
import { aiRouter } from "@spice-world/server/modules/mcp";
import { ordersRouter } from "@spice-world/server/modules/orders";
import { productsRouter } from "@spice-world/server/modules/products";
import { accountRouter, userRouter } from "@spice-world/server/modules/users";
import { corsPlugin } from "@spice-world/server/plugins/cors.plugin";
import { furinSync } from "@teyik0/furin/sync";
import { Elysia, setFileTypeDetector } from "elysia";
import { fileTypeFromBlob } from "file-type";

import { authHandler } from "./plugins/auth.plugin.tsx";
import { loggerPlugin } from "./plugins/logger.plugin";
import { openApiConfig, openApiLogin } from "./plugins/openapi.plugin.ts";
import { syncStream } from "./plugins/sync.plugin.ts";

setFileTypeDetector(fileTypeFromBlob);

const api = new Elysia({ normalize: false, allowUnsafeValidationDetails: true })
  .use(localeRouter)
  .use(categoryRouter)
  .use(collectionRouter)
  .use(productsRouter)
  .use(inventoryRouter)
  .use(discountRouter)
  .use(ordersRouter)
  .use(userRouter)
  .use(accountRouter)
  .use(cartRouter)
  .use(furinSync(sync));

const app = new Elysia({ normalize: false, allowUnsafeValidationDetails: true })
  .use(opentelemetry({ serviceName: SERVICE_NAME }))
  .use(loggerPlugin)
  .use(corsPlugin)
  .mount(authHandler)
  .use(openApiConfig)
  .use(openApiLogin)
  .use(aiRouter(api))
  .use(syncStream)
  .use(api)
  .use(furinSync(sync))
  .listen(Bun.env.PORT ?? 3001);

console.log(
  `🦊 Elysia is running at ${app.server?.hostname}:${app.server?.port}`,
);
export type App = typeof app;
