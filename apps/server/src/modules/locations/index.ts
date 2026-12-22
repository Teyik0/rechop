import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import { versionHeaders } from "../shared";
import * as LocationModel from "./model";
import { locationService, stockPoolService } from "./service";

export const locationRouter = new Elysia({
  normalize: false,
  name: "locations",
  prefix: "/locations",
  tags: ["Stock locations"],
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
      response: { 200: LocationModel.locationList },
      mcp: {
        name: "list_locations",
        description:
          "List the organization's stock locations, oldest first: a warehouse or a shop that holds stock, with its address, weekly opening hours (hours, null when it publishes none) and the current and coming exceptions to them, such as holidays, and its version, to send as x-version to update_location. Each inventory holds a quantity at each location (list_inventory_levels), and pools lists the stock pools that sell what the location holds. The first location is where a quantity goes when no locationId is sent.",
      },
    },
    async ({ organizationId }) =>
      await locationService.list({ organizationId }),
  )
  .post(
    "/",
    {
      member: true,
      body: LocationModel.postBody,
      response: { 201: LocationModel.locationResult },
      mcp: {
        name: "create_location",
        description:
          'Create a stock location. It holds nothing and no store sells from it until stock is moved there (transfer_stock, update_inventory) and a stock pool lists it (update_stock_pool). Example: { name: "Entrepôt Lyon" }.',
      },
    },
    async ({ body, invalidate, organizationId }) => {
      const outcome = await locationService.post({ ...body, organizationId });
      if (!(outcome instanceof Error)) {
        invalidate("/locations");
        invalidate("/inventories/:id/levels");
      }
      return outcome;
    },
  )
  .get(
    "/:locationId",
    {
      member: true,
      params: LocationModel.locationParams,
      response: { 200: LocationModel.locationResult },
    },
    async ({ params, organizationId }) =>
      await locationService.get({ ...params, organizationId }),
  )
  .patch(
    "/:locationId",
    {
      member: true,
      params: LocationModel.locationParams,
      body: LocationModel.patchBody,
      headers: versionHeaders,
      response: { 200: LocationModel.locationResult },
      mcp: {
        name: "update_location",
        description:
          'Change a stock location: its name, its address, its weekly opening hours and its exceptions. The stores that sell from it show its name, address, hours and exceptions to customers once hours is set; hours null hides it again and deletes its exceptions. hours is the whole week, replaced at once: read it with list_locations and send back every day, [] for a closed one. exceptions: { create: [{ startsOn, endsOn, label, ranges }], update: [{ id, … }], delete: [id] } sets periods that replace the week, both days included: ranges [] closes, other ranges open at those times. Two exceptions cannot share a day, so cut a period in two to open in the middle of holidays. Exceptions only inform customers: online orders stay open. Pass x-version: the version from list_locations; a stale version is rejected with the current one. Example, closed for two weeks in August: { exceptions: { create: [{ startsOn: "2027-08-02", endsOn: "2027-08-15", label: "Congés d’été", ranges: [] }] } }.',
      },
    },
    async ({ params, body, headers, invalidate, organizationId }) => {
      const outcome = await locationService.patch({
        ...params,
        ...body,
        expectedVersion: headers["x-version"],
        organizationId,
      });
      if (!(outcome instanceof Error)) {
        invalidate("/locations");
        invalidate("/locations/:locationId");
        invalidate("/inventories/:id/levels");
        invalidate("/orders/:id");
      }
      return outcome;
    },
  )
  .delete(
    "/:locationId",
    {
      member: true,
      params: LocationModel.locationParams,
      mcp: {
        name: "delete_location",
        description:
          "Delete a stock location that holds no stock and that no order reserved stock at, even one cancelled since. Transfer its stock first (transfer_stock). The organization keeps at least one location.",
      },
    },
    async ({ params, invalidate, organizationId }) => {
      const outcome = await locationService.delete({
        ...params,
        organizationId,
      });
      if (!(outcome instanceof Error)) {
        invalidate("/locations");
        invalidate("/stock-pools");
        invalidate("/inventories");
        invalidate("/inventories/facets");
        invalidate("/inventories/:id/levels");
      }
      return outcome;
    },
  );

export const stockPoolRouter = new Elysia({
  normalize: false,
  name: "stock-pools",
  prefix: "/stock-pools",
  tags: ["Stock pools"],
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
      response: { 200: LocationModel.stockPoolList },
      mcp: {
        name: "list_stock_pools",
        description:
          "List the organization's stock pools: the ordered locations each one sells from and the stores that sell from it. What a store can sell of a stock is the sum of what its pool's locations hold, and an order leaves from the first that holds all of it, otherwise from a few of them, their order deciding a tie.",
      },
    },
    async ({ organizationId }) =>
      await stockPoolService.list({ organizationId }),
  )
  .post(
    "/",
    {
      member: true,
      body: LocationModel.poolPostBody,
      response: { 201: LocationModel.stockPoolResult },
      mcp: {
        name: "create_stock_pool",
        description:
          'Create a stock pool from an ordered list of locations, then point stores at it with update_store (stockPoolId). Example: { name: "Europe", locations: ["<location id>"] }.',
      },
    },
    async ({ body, invalidate, organizationId }) => {
      const outcome = await stockPoolService.post({ ...body, organizationId });
      if (!(outcome instanceof Error)) {
        invalidate("/stock-pools");
        invalidate("/locations");
      }
      return outcome;
    },
  )
  .get(
    "/:stockPoolId",
    {
      member: true,
      params: LocationModel.stockPoolParams,
      response: { 200: LocationModel.stockPoolResult },
    },
    async ({ params, organizationId }) =>
      await stockPoolService.get({ ...params, organizationId }),
  )
  .patch(
    "/:stockPoolId",
    {
      member: true,
      params: LocationModel.stockPoolParams,
      body: LocationModel.poolPatchBody,
      response: { 200: LocationModel.stockPoolResult },
      mcp: {
        name: "update_stock_pool",
        description:
          "Rename a stock pool or replace its ordered list of locations: locations is sent whole, by priority: an order leaves from the first that holds all of it, otherwise from a few of them, their order deciding a tie. The stores of the pool sell at once what the new list holds.",
      },
    },
    async ({ params, body, invalidate, organizationId }) => {
      const outcome = await stockPoolService.patch({
        ...params,
        ...body,
        organizationId,
      });
      if (!(outcome instanceof Error)) {
        invalidate("/stock-pools");
        invalidate("/locations");
        invalidate("/products");
        invalidate("/products/facets");
        invalidate("/stores/:storeId/products");
      }
      return outcome;
    },
  )
  .delete(
    "/:stockPoolId",
    {
      member: true,
      params: LocationModel.stockPoolParams,
      mcp: {
        name: "delete_stock_pool",
        description:
          "Delete a stock pool no store sells from: move its stores to another pool first (update_store). Its locations and their stock stay. The organization keeps at least one pool.",
      },
    },
    async ({ params, invalidate, organizationId }) => {
      const outcome = await stockPoolService.delete({
        ...params,
        organizationId,
      });
      if (!(outcome instanceof Error)) {
        invalidate("/stock-pools");
        invalidate("/locations");
      }
      return outcome;
    },
  );
