import {
  betterAuthPlugin,
  isAdmin,
} from "@spice-world/server/plugins/auth.plugin";
import { cdnPlugin } from "@spice-world/server/plugins/cdn.plugin";
import { drizzleErrorPlugin } from "@spice-world/server/plugins/drizzle.plugin";
import { Elysia, status, t } from "elysia";

import { imageCleanupPlugin } from "../../plugins/image.plugin";
import { localeQuery } from "../locales/model";
import { localePlugin } from "../locales/plugin";
import { resolveCategory } from "../locales/resolve";
import { mcpPlugin } from "../mcp/tools";
import { uuidGuard } from "../shared";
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
  .use(mcpPlugin)
  .get(
    "/",
    {
      access: "optional",
      cdn: "categories",
      liveLocale: true,
      query: CategoryModel.getQuery,
      response: { 200: t.Array(CategoryModel.publicCategoryResult) },
      mcp: {
        name: "list_categories",
        description:
          "List categories with their attributes and values in one language. Filter by name.",
      },
    },
    async ({ query }) => await categoryService.get(query),
  )
  .post(
    "/",
    {
      access: "admin",
      body: CategoryModel.postBody,
      response: {
        201: CategoryModel.categoryResult,
      },
      imageCleanup: true,
    },
    async ({ body }) => await categoryService.post(body),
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
          "Return one category with its attributes and values. Use an id from list_categories.",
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
    async ({ params }) => {
      const result = await categoryService.delete(params);
      return result instanceof Error ? result : status(200);
    },
  )
  .patch(
    "/:id",
    {
      access: "admin",
      body: CategoryModel.patchBody,
      response: {
        200: CategoryModel.categoryResult,
      },
      imageCleanup: true,
      mcp: {
        name: "update_category",
        description:
          'Rename a category, or create, rename and delete its attributes and their values, in one atomic call. Every name edit is translations: { create: [{ locale, name }] for a language it lacks, update: [{ locale, name }] for one it has, delete: [locale] }, each language once. New attributes and values take translations: [{ locale, name }], e.g. { attributes: { update: [{ id, values: { create: [{ translations: [{ locale: "fr", name: "fumé" }] }], update: [{ id, translations: { update: [{ locale: "en", name: "smoked" }] } }] } }] } }.',
      },
    },
    async ({ body, params }) =>
      await categoryService.patch({ ...params, ...body }),
  );
