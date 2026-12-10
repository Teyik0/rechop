import { sync } from "@spice-world/server/lib/sync";
import {
  betterAuthPlugin,
  isAdmin,
} from "@spice-world/server/plugins/auth.plugin";
import { cdnPlugin } from "@spice-world/server/plugins/cdn.plugin";
import { drizzleErrorPlugin } from "@spice-world/server/plugins/drizzle.plugin";
import { furinSync } from "@teyik0/furin/sync";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import { t } from "../shared";
import * as LocaleModel from "./model";
import { localeService } from "./service";

export const localeRouter = new Elysia({
  normalize: false,
  name: "locales",
  prefix: "/locales",
  tags: ["Locales"],
})
  .use(drizzleErrorPlugin)
  .use(betterAuthPlugin)
  .use(cdnPlugin)
  .use(furinSync(sync))
  .use(mcpPlugin)
  .get(
    "/",
    {
      access: "optional",
      cdn: "locales",
      response: {
        200: t.Array(LocaleModel.localeResult, {
          maxItems: LocaleModel.MAX_LOCALES,
        }),
      },
      mcp: {
        name: "list_languages",
        audience: ["admin", "shop"],
        description:
          "List the catalog languages; an admin also sees the ones not live yet. Pass the default one's code as locale to the catalog and cart tools, unless the user names another live language.",
      },
    },
    async ({ user }) => await localeService.get({ live: !isAdmin(user) }),
  )
  .post(
    "/",
    {
      access: "admin",
      body: LocaleModel.postBody,
      response: { 201: LocaleModel.localeResult },
      mcp: {
        name: "add_language",
        description:
          'Add a catalog language. It starts offline: fill its translations, then put it live with update_language. Example: { code: "en" }.',
      },
    },
    async ({ body, mutation }) => await localeService.post(mutation, body),
  )
  .patch(
    "/:code",
    {
      access: "admin",
      params: LocaleModel.localeParams,
      body: LocaleModel.patchBody,
      response: { 200: LocaleModel.localeResult },
      mcp: {
        name: "update_language",
        description:
          "Put a language live with enabled: true, refused with the counts of what is missing until the whole catalog is translated in it. Take it offline with enabled: false, except the default language. Make a live language the default with isDefault: true; the store shows the default language.",
      },
    },
    async ({ params, body, invalidate, mutation }) => {
      invalidate("/locales");
      invalidate("/products");
      return await localeService.patch(mutation, { ...params, ...body });
    },
  )
  .delete(
    "/:code",
    {
      access: "admin",
      params: LocaleModel.localeParams,
      mcp: {
        name: "remove_language",
        description:
          "Remove a language that is not live, with every translation written in it. Irreversible. Refused for a live language (take it offline first) and for a language orders were placed in.",
      },
    },
    async ({ params, invalidate, mutation }) => {
      invalidate("/locales");
      return await localeService.delete(mutation, params);
    },
  );
