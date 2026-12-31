import { furin, notFound } from "@teyik0/furin";
import { Elysia } from "elysia";

import type { EveryLocale } from "./lib/locales";
import { shopLocales } from "./lib/locales";
import { pageError } from "./lib/page-error";
import { env, rechop } from "./lib/rechop";

const app = new Elysia().use(
  await furin({
    style: "nextjs",
    i18n: {
      locales: ["fr", "en"] satisfies EveryLocale,
      resolve: async () => {
        const { data, error } = await rechop.store();
        if (error) {
          if (error.status === 404) {
            notFound();
          }
          throw pageError(error);
        }
        return shopLocales(data.locales);
      },
      origin: env.SITE_URL,
      tags: ["locales"],
      revalidate: 60,
    },
  }),
);

export const port = Number(Bun.env.PORT ?? 4172);
export const idleTimeout = 120;

if (import.meta.main) {
  app.listen(port, (server) => {
    console.info(`Boutique : http://localhost:${server.port}`);
  });
}
export default app;
