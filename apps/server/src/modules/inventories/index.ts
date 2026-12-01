import { betterAuthPlugin } from "@spice-world/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@spice-world/server/plugins/drizzle.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia, t } from "elysia";

import { uuidGuard } from "../shared";
import * as InventoryModel from "./model";
import { inventoryService } from "./service";

export const inventoryRouter = new Elysia({
  name: "inventories",
  prefix: "/inventories",
  tags: ["Inventories"],
})
  .use(drizzleErrorPlugin)
  .use(betterAuthPlugin)
  .use(furinInvalidate())
  .get(
    "/",
    {
      access: "admin",
      query: InventoryModel.getQuery,
      response: { 200: t.Array(InventoryModel.inventoryResult) },
    },
    async ({ query }) => await inventoryService.get(query),
  )
  .get(
    "/facets",
    {
      access: "admin",
      query: InventoryModel.facetsQuery,
      response: { 200: InventoryModel.facets },
    },
    async ({ query }) => await inventoryService.facets(query),
  )
  .post(
    "/",
    {
      access: "admin",
      body: InventoryModel.postBody,
      response: { 201: InventoryModel.inventoryResult },
    },
    async ({ body, invalidate }) => {
      const outcome = await inventoryService.post(body);
      if (!(outcome instanceof Error)) {
        invalidate("/inventories");
        invalidate("/inventories/facets");
      }
      return outcome;
    },
  )
  .guard({ schema: "merge", params: uuidGuard })
  .get(
    "/:id",
    {
      access: "admin",
      response: { 200: InventoryModel.inventoryResult },
    },
    async ({ params }) => await inventoryService.getById(params),
  )
  .get(
    "/:id/products",
    {
      access: "admin",
      query: InventoryModel.productsQuery,
      response: { 200: t.Array(InventoryModel.stockProduct) },
    },
    async ({ params, query }) =>
      await inventoryService.products({ ...params, ...query }),
  )
  .patch(
    "/:id",
    {
      access: "admin",
      body: InventoryModel.patchBody,
      response: { 200: InventoryModel.inventoryResult },
    },
    async ({ params, body, invalidate }) => {
      const outcome = await inventoryService.patch({ ...params, ...body });
      if (!(outcome instanceof Error)) {
        invalidate("/products");
        invalidate("/products/facets");
        invalidate("/inventories");
        invalidate("/inventories/facets");
        invalidate("/inventories/:id");
      }
      return outcome;
    },
  )
  .delete("/:id", { access: "admin" }, async ({ params, invalidate }) => {
    const outcome = await inventoryService.delete(params);
    if (!(outcome instanceof Error)) {
      invalidate("/inventories");
      invalidate("/inventories/facets");
    }
    return outcome;
  });
