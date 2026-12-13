import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import * as PriceListModel from "./model";
import { priceListService } from "./service";

export const priceListRouter = new Elysia({
  normalize: false,
  name: "price-lists",
  prefix: "/price-lists",
  tags: ["Price lists"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(mcpPlugin)
  .get(
    "/",
    {
      member: true,
      response: { 200: PriceListModel.priceListList },
      mcp: {
        name: "list_price_lists",
        description:
          "List the organization's price lists: each has one currency, and each store sells at the prices of one list (stores). A variant's prices map a list id to its amount in that list's currency, in cents.",
      },
    },
    async ({ organizationId }) =>
      await priceListService.list({ organizationId }),
  )
  .post(
    "/",
    {
      member: true,
      body: PriceListModel.postBody,
      response: { 201: PriceListModel.priceListResult },
      mcp: {
        name: "create_price_list",
        description:
          'Create a price list in one currency, to price variants for a store that sells in it. Example: { name: "Prix pro", currency: "EUR" }.',
      },
    },
    async ({ body, organizationId }) =>
      await priceListService.post({ ...body, organizationId }),
  )
  .get(
    "/:priceListId",
    {
      member: true,
      params: PriceListModel.priceListParams,
      response: { 200: PriceListModel.priceListResult },
    },
    async ({ params, organizationId }) =>
      await priceListService.get({ ...params, organizationId }),
  )
  .patch(
    "/:priceListId",
    {
      member: true,
      params: PriceListModel.priceListParams,
      body: PriceListModel.patchBody,
      response: { 200: PriceListModel.priceListResult },
      mcp: {
        name: "update_price_list",
        description:
          "Rename a price list. Its currency never changes: create another list for another currency.",
      },
    },
    async ({ params, body, organizationId }) =>
      await priceListService.patch({ ...params, ...body, organizationId }),
  )
  .delete(
    "/:priceListId",
    {
      member: true,
      params: PriceListModel.priceListParams,
      mcp: {
        name: "delete_price_list",
        description:
          "Delete a price list and every price in it. A list a store sells at cannot be deleted: give the store another list first with update_store. Neither can the only list that prices a published product above 0: price those products in another list, or unpublish them, first (the error lists them).",
      },
    },
    async ({ params, organizationId }) =>
      await priceListService.delete({ ...params, organizationId }),
  );
