import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { Elysia, status } from "elysia";

import { imageCleanupPlugin } from "../../plugins/image.plugin";
import { TAKE_MAX } from "../constants";
import { mcpPlugin } from "../mcp/tools";
import { t, uuidGuard, versionHeaders } from "../shared";
import * as CategoryModel from "./model";
import { categoryService } from "./service";

export const categoryRouter = new Elysia({
  normalize: false,
  name: "categories",
  prefix: "/categories",
  tags: ["Categories"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(imageCleanupPlugin)
  .use(betterAuthPlugin)
  .use(mcpPlugin)
  .get(
    "/",
    {
      member: "catalog",
      query: CategoryModel.getQuery,
      response: {
        200: t.Array(CategoryModel.listedCategory, {
          maxItems: TAKE_MAX,
        }),
      },
      mcp: {
        name: "list_categories",
        description:
          "List categories in the order customers see them, with their version, default VAT rate, attributes and values in one language. Filter by name.",
      },
    },
    async ({ query, organizationId }) =>
      await categoryService.get({ ...query, organizationId }),
  )
  .post(
    "/",
    {
      member: "catalog",
      body: CategoryModel.postBody,
      response: {
        201: CategoryModel.categoryResult,
      },
      imageCleanup: true,
      mcp: {
        name: "create_category",
        description:
          'Create a category with its image and its attributes, in one atomic call. It comes last in the list: update_category moves it. defaultTaxRate is the French VAT rate its new products take, in hundredths of a percent, 2000 (20 %) when left out: 550 for spices or groceries, 1000 for dishes to take away. url is the public https address of the image, required: the server downloads it. attributes tell the variants of its products apart: [{ translations, values: [{ translations }] }], each text list one item per language. e.g. { translations: [{ locale: "fr", name: "poivres" }], url: "https://example.com/poivres.jpg", attributes: [{ translations: [{ locale: "fr", name: "poids" }], values: [{ translations: [{ locale: "fr", name: "50 g" }] }] }] }.',
      },
    },
    async ({ body, organizationId }) =>
      await categoryService.post({ ...body, organizationId }),
  )
  .get(
    "/count",
    {
      member: "catalog",
      mcp: { name: "count_categories", description: "Count categories." },
    },
    async ({ organizationId }) =>
      await categoryService.count({ organizationId }),
  )
  .guard({ schema: "merge", params: uuidGuard })
  .get(
    "/:id",
    {
      member: "catalog",
      response: { 200: CategoryModel.categoryResult },
      mcp: {
        name: "get_category",
        description:
          "Return one category with its version, default VAT rate, attributes and values in every language. Use an id from list_categories.",
      },
    },
    async ({ params, organizationId }) =>
      await categoryService.getById({ ...params, organizationId }),
  )
  .delete(
    "/:id",
    {
      member: "catalog",
      imageCleanup: true,
      mcp: {
        name: "delete_category",
        description: "Delete a category by id. Irreversible.",
      },
    },
    async ({ params, organizationId }) => {
      const result = await categoryService.delete({
        ...params,
        organizationId,
      });
      return result instanceof Error ? result : status(200);
    },
  )
  .patch(
    "/:id",
    {
      member: "catalog",
      body: CategoryModel.patchBody,
      headers: versionHeaders,
      response: {
        200: CategoryModel.categoryResult,
      },
      imageCleanup: true,
      mcp: {
        name: "update_category",
        description:
          'Rename a category, move it (position, from 0 for the first place of the list customers see; the others keep their order), change the VAT rate its new products take (defaultTaxRate; the products it already holds keep theirs, update_products changes them), replace its image (url, a public https address the server downloads) and create, rename or delete its attributes and their values, in one atomic call: this is the only way to edit attributes and values. Pass x-version from get_category or list_categories; a stale version is rejected. Every operation list is optional and an empty one changes nothing. attributes: { create: [{ translations, values: [{ translations }] }] with its first values, update: [{ id, translations }], delete: [id] }. values, for attributes that already exist: { create: [{ attributeId, translations }], update: [{ id, translations }], delete: [id] }. A new name takes translations: [{ locale, name }]; a name edit takes translations: { create: [{ locale, name }] for a language it lacks, update: [{ locale, name }] for one it has, delete: [locale] }, each language once. e.g. { x_version: 3, values: { create: [{ attributeId, translations: [{ locale: "fr", name: "fumé" }] }], update: [{ id, translations: { update: [{ locale: "en", name: "smoked" }] } }] } }. If ids or languages do not resolve nothing is saved and details.problems lists every one to fix.',
      },
    },
    async ({ body, headers, params, organizationId }) =>
      await categoryService.patch({
        ...params,
        organizationId,
        ...body,
        expectedVersion: headers["x-version"],
      }),
  );
