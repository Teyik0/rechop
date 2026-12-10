import { sync } from "@spice-world/server/lib/sync";
import { betterAuthPlugin } from "@spice-world/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@spice-world/server/plugins/drizzle.plugin";
import { furinSync } from "@teyik0/furin/sync";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import { t, TAKE_MAX, uuidGuard } from "../shared";
import * as InventoryModel from "./model";
import { inventoryService } from "./service";

export const inventoryRouter = new Elysia({
  normalize: false,
  name: "inventories",
  prefix: "/inventories",
  tags: ["Inventories"],
})
  .use(drizzleErrorPlugin)
  .use(betterAuthPlugin)
  .use(furinSync(sync))
  .use(mcpPlugin)
  .get(
    "/",
    {
      access: "admin",
      query: InventoryModel.getQuery,
      response: {
        200: t.Array(InventoryModel.inventoryResult, { maxItems: TAKE_MAX }),
      },
      mcp: {
        name: "list_inventories",
        description:
          "List stock inventories with quantity, reserved and low-stock threshold. Filter by out or low stock, shared or product-owned, selling or idle.",
      },
    },
    async ({ query }) => await inventoryService.get(query),
  )
  .get(
    "/facets",
    {
      access: "admin",
      query: InventoryModel.facetsQuery,
      response: { 200: InventoryModel.facets },
      mcp: {
        name: "inventory_facets",
        description:
          "Count inventories by stock state, owner and sale activity for the filters.",
      },
    },
    async ({ query }) => await inventoryService.facets(query),
  )
  .post(
    "/",
    {
      access: "admin",
      body: InventoryModel.postBody,
      response: { 201: InventoryModel.inventoryResult },
      mcp: {
        name: "create_inventory",
        description:
          "Create a shared stock. quantity and lowStockAt are in the stock's base unit: piece, mg, ml, mm or mm².",
      },
    },
    async ({ body, invalidate, mutation }) => {
      invalidate("/inventories/facets");
      return await inventoryService.post(mutation, body);
    },
  )
  .guard({ schema: "merge", params: uuidGuard })
  .get(
    "/:id",
    {
      access: "admin",
      response: { 200: InventoryModel.inventoryResult },
      mcp: {
        name: "get_inventory",
        description: "Return one inventory. Use an id from list_inventories.",
      },
    },
    async ({ params }) => await inventoryService.getById(params),
  )
  .get(
    "/:id/products",
    {
      access: "admin",
      query: InventoryModel.productsQuery,
      response: {
        200: t.Array(InventoryModel.stockProduct, { maxItems: TAKE_MAX }),
      },
      mcp: {
        name: "list_inventory_products",
        description: "List the products that draw from an inventory.",
      },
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
      mcp: {
        name: "update_inventory",
        description:
          "Either rename, adjust by a signed delta or change lowStockAt; or set the absolute count after a stock take. Not both.",
      },
    },
    async ({ params, body, invalidate, mutation }) => {
      invalidate("/products");
      invalidate("/products/facets");
      invalidate("/inventories");
      invalidate("/inventories/facets");
      return await inventoryService.patch(mutation, { ...params, ...body });
    },
  )
  .delete(
    "/:id",
    {
      access: "admin",
      mcp: {
        name: "delete_inventory",
        description: "Delete an inventory by id. Irreversible.",
      },
    },
    async ({ params, invalidate, mutation }) => {
      invalidate("/inventories");
      invalidate("/inventories/facets");
      return await inventoryService.delete(mutation, params);
    },
  );
