import "@rechop/server/lib/env";
import { instrumentation } from "@rechop/server/lib/observability/telemetry";
import { cartRouter } from "@rechop/server/modules/carts";
import { categoryRouter } from "@rechop/server/modules/categories";
import { collectionRouter } from "@rechop/server/modules/collections";
import { discountRouter } from "@rechop/server/modules/discounts";
import { fulfillmentRouter } from "@rechop/server/modules/fulfillments";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import { localeRouter } from "@rechop/server/modules/locales";
import {
  locationRouter,
  stockPoolRouter,
} from "@rechop/server/modules/locations";
import { aiRouter } from "@rechop/server/modules/mcp";
import { ordersRouter } from "@rechop/server/modules/orders";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import { accountRouter, userRouter } from "@rechop/server/modules/users";
import { corsPlugin } from "@rechop/server/plugins/cors.plugin";
import { Elysia, setFileTypeDetector } from "elysia";
import { fileTypeFromBlob } from "file-type";

import { authHandler } from "./plugins/auth.plugin.tsx";
import { loggerPlugin } from "./plugins/logger.plugin";
import { openApiConfig, openApiLogin } from "./plugins/openapi.plugin.ts";

setFileTypeDetector(fileTypeFromBlob);

const api = new Elysia({ normalize: false, allowUnsafeValidationDetails: true })
  .use(localeRouter)
  .use(categoryRouter)
  .use(collectionRouter)
  .use(productsRouter)
  .use(inventoryRouter)
  .use(discountRouter)
  .use(ordersRouter)
  .use(fulfillmentRouter)
  .use(userRouter)
  .use(accountRouter)
  .use(organizationRouter)
  .use(locationRouter)
  .use(stockPoolRouter)
  .use(storeRouter)
  .use(cartRouter);

const app = new Elysia({ normalize: false, allowUnsafeValidationDetails: true })
  .use(instrumentation)
  .use(loggerPlugin)
  .use(corsPlugin)
  .mount(authHandler)
  .use(openApiConfig)
  .use(openApiLogin)
  .use(aiRouter(api))
  .use(api)
  .listen(Bun.env.PORT ?? 3001);

console.log(
  `🦊 Elysia is running at ${app.server?.hostname}:${app.server?.port}`,
);
export type App = typeof app;
