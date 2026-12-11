import { betterAuthPlugin } from "@spice-world/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@spice-world/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@spice-world/server/plugins/validation.plugin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import { t, uuidGuard, versionHeaders } from "../shared";
import * as CollectionModel from "./model";
import { collectionService } from "./service";

export const collectionRouter = new Elysia({
  normalize: false,
  name: "collections",
  prefix: "/collections",
  tags: ["Collections"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(mcpPlugin)
  .get(
    "/",
    {
      member: true,
      response: { 200: t.ArrayUnbounded(CollectionModel.collectionResult) },
      mcp: {
        name: "list_collections",
        description: "List curated collections with their ordered product ids.",
      },
    },
    async ({ organizationId }) =>
      await collectionService.get({ organizationId }),
  )
  .post(
    "/",
    {
      member: true,
      body: CollectionModel.postBody,
      response: { 201: CollectionModel.collectionResult },
      mcp: {
        name: "create_collection",
        description:
          'Create a collection. The order of productIds is the display order. e.g. { handle: "summer", translations: [{ locale: "fr", name: "été" }], productIds: [] }.',
      },
    },
    async ({ body, organizationId }) =>
      await collectionService.post({ ...body, organizationId }),
  )
  .guard({ schema: "merge", params: uuidGuard })
  .get(
    "/:id",
    {
      member: true,
      response: {
        200: CollectionModel.collectionResult,
      },
      mcp: {
        name: "get_collection",
        description:
          "Return one collection with its version. Use an id from list_collections.",
      },
    },
    async ({ params, organizationId }) =>
      await collectionService.getById({ ...params, organizationId }),
  )
  .patch(
    "/:id",
    {
      member: true,
      body: CollectionModel.patchBody,
      headers: versionHeaders,
      response: {
        200: CollectionModel.collectionResult,
      },
      mcp: {
        name: "update_collection",
        description:
          "Change a collection's handle, name or products. A name edit is translations: { create: [{ locale, name }] for a language it lacks, update: [{ locale, name }] for one it has, delete: [locale] }, each language once. products: { add: [id], remove: [id] } adds products at the end and removes others, keeping the order; productIds instead sets the whole ordered list, to reorder. Send one or the other. Pass x-version from get_collection; a stale version is rejected with the current one. If products or languages do not resolve nothing is saved and details.problems lists every one to fix.",
      },
    },
    async ({ body, headers, params, organizationId }) =>
      await collectionService.patch({
        organizationId,
        ...params,
        ...body,
        expectedVersion: headers["x-version"],
      }),
  )
  .delete(
    "/:id",
    {
      member: true,
      mcp: {
        name: "delete_collection",
        description:
          "Delete a collection by id. Its products are kept. Irreversible.",
      },
    },
    async ({ params, organizationId }) =>
      await collectionService.delete({ ...params, organizationId }),
  );
