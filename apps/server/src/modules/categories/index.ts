import { sync } from "@spice-world/server/lib/sync";
import {
  betterAuthPlugin,
  isAdmin,
} from "@spice-world/server/plugins/auth.plugin";
import { cdnPlugin } from "@spice-world/server/plugins/cdn.plugin";
import { drizzleErrorPlugin } from "@spice-world/server/plugins/drizzle.plugin";
import { furinSync } from "@teyik0/furin/sync";
import { Elysia } from "elysia";

import { imageCleanupPlugin } from "../../plugins/image.plugin";
import { localeQuery } from "../locales/model";
import { localePlugin } from "../locales/plugin";
import { resolveCategory } from "../locales/resolve";
import { mcpPlugin } from "../mcp/tools";
import { t, TAKE_MAX, uuidGuard, versionHeaders } from "../shared";
import * as CategoryModel from "./model";
import { categoryService } from "./service";

export const categoryRouter = new Elysia({
  normalize: false,
  name: "categories",
  prefix: "/categories",
  tags: ["Categories"],
})
  .use(drizzleErrorPlugin)
  .use(imageCleanupPlugin)
  .use(betterAuthPlugin)
  .use(cdnPlugin)
  .use(localePlugin)
  .use(furinSync(sync))
  .use(mcpPlugin)
  .get(
    "/",
    {
      access: "optional",
      cdn: "categories",
      liveLocale: true,
      query: CategoryModel.getQuery,
      response: {
        200: t.Array(CategoryModel.publicCategoryResult, {
          maxItems: TAKE_MAX,
        }),
      },
      mcp: {
        name: "list_categories",
        description:
          "List categories with their version, attributes and values in one language. Filter by name.",
      },
    },
    async ({ query }) => await categoryService.get(query),
  )
  .post(
    "/",
    {
      access: "admin",
      idempotent: false,
      body: CategoryModel.postBody,
      response: {
        201: CategoryModel.categoryResult,
      },
      imageCleanup: true,
    },
    async ({ body, invalidate }) => {
      invalidate("/categories/count");
      return await categoryService.post(body);
    },
  )
  .get(
    "/count",
    {
      access: "optional",
      cdn: "categories",
      mcp: { name: "count_categories", description: "Count categories." },
    },
    async () => await categoryService.count(),
  )
  .guard({ schema: "merge", params: uuidGuard })
  .get(
    "/:id",
    {
      access: "optional",
      cdn: "category",
      liveLocale: true,
      query: localeQuery,
      response: {
        200: t.Union([
          CategoryModel.categoryResult,
          CategoryModel.publicCategoryResult,
        ]),
      },
      mcp: {
        name: "get_category",
        description:
          "Return one category with its version, attributes and values in every language. Use an id from list_categories.",
      },
    },
    async ({ params, query, user }) => {
      const category = await categoryService.getById(params);
      return category instanceof Error || isAdmin(user)
        ? category
        : resolveCategory(category, query.locale);
    },
  )
  .delete(
    "/:id",
    {
      access: "admin",
      imageCleanup: true,
      mcp: {
        name: "delete_category",
        description: "Delete a category by id. Irreversible.",
      },
    },
    async ({ params, invalidate, mutation }) => {
      invalidate("/categories");
      invalidate("/categories/count");
      return await categoryService.delete(mutation, params);
    },
  )
  .patch(
    "/:id",
    {
      access: "admin",
      idempotent: false,
      body: CategoryModel.patchBody,
      headers: versionHeaders,
      response: {
        200: CategoryModel.categoryResult,
      },
      imageCleanup: true,
      mcp: {
        name: "update_category",
        description:
          'Rename a category and create, rename or delete its attributes and their values, in one atomic call: this is the only way to edit attributes and values. Pass x-version from get_category or list_categories; a stale version is rejected. Every operation list is optional and an empty one changes nothing. attributes: { create: [{ translations, values: [{ translations }] }] with its first values, update: [{ id, translations }], delete: [id] }. values, for attributes that already exist: { create: [{ attributeId, translations }], update: [{ id, translations }], delete: [id] }. A new name takes translations: [{ locale, name }]; a name edit takes translations: { create: [{ locale, name }] for a language it lacks, update: [{ locale, name }] for one it has, delete: [locale] }, each language once. e.g. { x_version: 3, values: { create: [{ attributeId, translations: [{ locale: "fr", name: "fumé" }] }], update: [{ id, translations: { update: [{ locale: "en", name: "smoked" }] } }] } }. If ids or languages do not resolve nothing is saved and details.problems lists every one to fix.',
      },
    },
    async ({ body, headers, params, invalidate }) => {
      invalidate("/categories");
      invalidate("/products");
      return await categoryService.patch({
        ...params,
        ...body,
        expectedVersion: headers["x-version"],
      });
    },
  );
