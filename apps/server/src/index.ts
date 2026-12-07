import "@spice-world/server/lib/env";
import { opentelemetry } from "@elysia/opentelemetry";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { BatchSpanProcessor } from "@opentelemetry/sdk-trace-node";
import { env } from "@spice-world/server/lib/env";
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
import { Elysia, setFileTypeDetector } from "elysia";
import { fileTypeFromBlob } from "file-type";

import { authHandler } from "./plugins/auth.plugin.tsx";
import { loggerPlugin } from "./plugins/logger.plugin";
import { openApiConfig, openApiLogin } from "./plugins/openapi.plugin.ts";
import { validationPlugin } from "./plugins/validation.plugin";

setFileTypeDetector(fileTypeFromBlob);

const api = new Elysia({ normalize: false, allowUnsafeValidationDetails: true })
  .use(validationPlugin)
  .use(localeRouter)
  .use(categoryRouter)
  .use(collectionRouter)
  .use(productsRouter)
  .use(inventoryRouter)
  .use(discountRouter)
  .use(ordersRouter)
  .use(userRouter)
  .use(accountRouter)
  .use(cartRouter);

const app = new Elysia({ normalize: false, allowUnsafeValidationDetails: true })
  .use(
    opentelemetry({
      spanProcessors: [
        new BatchSpanProcessor(
          new OTLPTraceExporter({
            url: "https://api.axiom.co/v1/traces",
            headers: {
              Authorization: `Bearer ${env.AXIOM_TOKEN}`,
              "X-Axiom-Dataset": "spice-world",
            },
          }),
        ),
      ],
    }),
  )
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
