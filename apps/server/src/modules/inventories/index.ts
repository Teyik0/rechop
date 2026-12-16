import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia } from "elysia";

import { MAX_LOCATIONS } from "../locations/constants";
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
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(furinInvalidate())
  .use(mcpPlugin)
  .get(
    "/",
    {
      member: true,
      query: InventoryModel.getQuery,
      response: {
        200: t.Array(InventoryModel.inventoryResult, { maxItems: TAKE_MAX }),
      },
      mcp: {
        name: "list_inventories",
        description:
          "List stock inventories with quantity, reserved and low-stock threshold. Filter by out or low stock, shared or product-owned, selling or idle. Without locationId the figures are totals over every location; with it (list_locations), only the stocks created at that location or that it has held, with its own quantity, reserved and state.",
      },
    },
    async ({ query, organizationId }) =>
      await inventoryService.get({ ...query, organizationId }),
  )
  .get(
    "/facets",
    {
      member: true,
      query: InventoryModel.facetsQuery,
      response: { 200: InventoryModel.facets },
      mcp: {
        name: "inventory_facets",
        description:
          "Count inventories by stock state, owner and sale activity for the filters, over every location or at locationId alone.",
      },
    },
    async ({ query, organizationId }) =>
      await inventoryService.facets({ ...query, organizationId }),
  )
  .post(
    "/",
    {
      member: true,
      body: InventoryModel.postBody,
      response: { 201: InventoryModel.inventoryResult },
      mcp: {
        name: "create_inventory",
        description:
          "Create a shared stock. quantity and lowStockAt are in the stock's base unit: piece, mg, ml, mm or mm². quantity goes to locationId, or to the organization's first location.",
      },
    },
    async ({ body, invalidate, organizationId }) => {
      const outcome = await inventoryService.post({ ...body, organizationId });
      if (!(outcome instanceof Error)) {
        invalidate("/inventories");
        invalidate("/inventories/facets");
      }
      return outcome;
    },
  )
  .get(
    "/assembly/:variantId",
    {
      member: true,
      params: InventoryModel.assemblyParams,
      query: InventoryModel.assemblyQuery,
      response: { 200: InventoryModel.assemblyResult },
      mcp: {
        name: "get_pack_recipe",
        description:
          "Read what one variant of a fixed pack takes from each stock, how many more packs the stocks of one location can make now and how many ready-made packs that location has left, before assemble_packs. locationId defaults to the organization's first location.",
      },
    },
    async ({ params, query, organizationId }) =>
      await inventoryService.recipe({ ...params, ...query, organizationId }),
  )
  .post(
    "/assembly/:variantId",
    {
      member: true,
      params: InventoryModel.assemblyParams,
      body: InventoryModel.assembleBody,
      response: { 200: InventoryModel.inventoryResult },
      mcp: {
        name: "assemble_packs",
        description:
          "Assemble ready-made packs ahead of orders: take quantity packs' worth of each item out of their stocks and add quantity to the pack variant's own ready-made stock, created on the first assembly. Packs are assembled from the stock of one location, into that location: locationId, or the organization's first location. Orders take ready-made packs first. Only a fixed pack variant can be assembled, and its slots cannot change while ready-made packs are left. Undo with disassemble_packs.",
      },
    },
    async ({ params, body, invalidate, organizationId }) => {
      const outcome = await inventoryService.assemble({
        ...params,
        ...body,
        organizationId,
      });
      if (!(outcome instanceof Error)) {
        invalidate("/products");
        invalidate("/stores/:storeId/products");
        invalidate("/products/facets");
        invalidate("/inventories");
        invalidate("/inventories/facets");
        invalidate("/inventories/:id");
        invalidate("/inventories/:id/products");
        invalidate("/inventories/:id/levels");
        invalidate("/inventories/assembly/:variantId");
      }
      return outcome;
    },
  )
  .post(
    "/disassembly/:variantId",
    {
      member: true,
      params: InventoryModel.assemblyParams,
      body: InventoryModel.assembleBody,
      response: { 200: InventoryModel.inventoryResult },
      mcp: {
        name: "disassemble_packs",
        description:
          "Take ready-made packs apart: remove quantity from the pack variant's ready-made stock and put each item back into its stock, at the same location (locationId, or the organization's first location), as the pack's recipe reads now. Only ready-made packs no order holds can be taken apart.",
      },
    },
    async ({ params, body, invalidate, organizationId }) => {
      const outcome = await inventoryService.disassemble({
        ...params,
        ...body,
        organizationId,
      });
      if (!(outcome instanceof Error)) {
        invalidate("/products");
        invalidate("/stores/:storeId/products");
        invalidate("/products/facets");
        invalidate("/inventories");
        invalidate("/inventories/facets");
        invalidate("/inventories/:id");
        invalidate("/inventories/:id/levels");
        invalidate("/inventories/assembly/:variantId");
      }
      return outcome;
    },
  )
  .guard({ schema: "merge", params: uuidGuard })
  .get(
    "/:id",
    {
      member: true,
      response: { 200: InventoryModel.inventoryResult },
      mcp: {
        name: "get_inventory",
        description: "Return one inventory. Use an id from list_inventories.",
      },
    },
    async ({ params, organizationId }) =>
      await inventoryService.getById({ ...params, organizationId }),
  )
  .get(
    "/:id/products",
    {
      member: true,
      query: InventoryModel.productsQuery,
      response: {
        200: t.Array(InventoryModel.stockProduct, { maxItems: TAKE_MAX }),
      },
      mcp: {
        name: "list_inventory_products",
        description: "List the products that draw from an inventory.",
      },
    },
    async ({ params, query, organizationId }) =>
      await inventoryService.products({ ...params, ...query, organizationId }),
  )
  .patch(
    "/:id",
    {
      member: true,
      body: InventoryModel.patchBody,
      response: { 200: InventoryModel.inventoryResult },
      mcp: {
        name: "update_inventory",
        description:
          "Either rename, adjust by a signed delta or change lowStockAt; or set the absolute count after a stock take. Not both. adjust and count apply to one stock location: locationId, or the organization's first location (list_locations). count sets what that location holds; list_inventory_levels reads each location. Move stock between locations with transfer_stock.",
      },
    },
    async ({ params, body, invalidate, organizationId }) => {
      const outcome = await inventoryService.patch({
        ...params,
        ...body,
        organizationId,
      });
      if (!(outcome instanceof Error)) {
        invalidate("/products");
        invalidate("/stores/:storeId/products");
        invalidate("/products/facets");
        invalidate("/inventories");
        invalidate("/inventories/facets");
        invalidate("/inventories/:id");
        invalidate("/inventories/:id/levels");
        invalidate("/inventories/assembly/:variantId");
      }
      return outcome;
    },
  )
  .get(
    "/:id/levels",
    {
      member: true,
      response: {
        200: t.Array(InventoryModel.stockLevel, { maxItems: MAX_LOCATIONS }),
      },
      mcp: {
        name: "list_inventory_levels",
        description:
          "List what each stock location holds of an inventory: on hand, reserved by open orders, and quantity still sellable. Every location is listed, with zeros where it holds none.",
      },
    },
    async ({ params, organizationId }) =>
      await inventoryService.levels({ ...params, organizationId }),
  )
  .post(
    "/:id/transfers",
    {
      member: true,
      body: InventoryModel.transferBody,
      response: { 200: InventoryModel.inventoryResult },
      mcp: {
        name: "transfer_stock",
        description:
          'Move quantity of an inventory from one stock location to another, in one step. Only stock no open order holds can move. The total does not change; what each store can sell follows the locations of its stock pool. Example: { id, from: "<location id>", to: "<location id>", quantity: 12 }.',
      },
    },
    async ({ params, body, invalidate, organizationId }) => {
      const outcome = await inventoryService.transfer({
        ...params,
        ...body,
        organizationId,
      });
      if (!(outcome instanceof Error)) {
        invalidate("/products");
        invalidate("/stores/:storeId/products");
        invalidate("/products/facets");
        invalidate("/inventories");
        invalidate("/inventories/facets");
        invalidate("/inventories/:id");
        invalidate("/inventories/:id/levels");
        invalidate("/inventories/assembly/:variantId");
      }
      return outcome;
    },
  )
  .delete(
    "/:id",
    {
      member: true,
      mcp: {
        name: "delete_inventory",
        description: "Delete an inventory by id. Irreversible.",
      },
    },
    async ({ params, invalidate, organizationId }) => {
      const outcome = await inventoryService.delete({
        ...params,
        organizationId,
      });
      if (!(outcome instanceof Error)) {
        invalidate("/inventories");
        invalidate("/inventories/facets");
      }
      return outcome;
    },
  );
