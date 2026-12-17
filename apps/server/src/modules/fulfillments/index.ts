import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import { uuidGuard } from "../shared";
import * as FulfillmentModel from "./model";
import { fulfillmentService } from "./service";

export const fulfillmentRouter = new Elysia({
  normalize: false,
  name: "fulfillments",
  prefix: "/fulfillments",
  tags: ["Fulfillments"],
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
      query: FulfillmentModel.getQuery,
      response: { 200: FulfillmentModel.listResult },
      mcp: {
        name: "list_fulfillments",
        description:
          'List the parcels of paid orders, one per stock location an order leaves from, newest order first (sortDir asc for the oldest). Use for what a warehouse has to prepare or ship; unpaid orders are never listed. Example: { locationId, status: ["PENDING"], sortDir: "asc" }.',
      },
    },
    async ({ query, organizationId }) =>
      await fulfillmentService.list({ ...query, organizationId }),
  )
  .get(
    "/facets",
    {
      member: true,
      query: FulfillmentModel.facetsQuery,
      response: { 200: FulfillmentModel.facets },
      mcp: {
        name: "fulfillment_facets",
        description:
          "Count the parcels of paid orders by status, for one location, one store or all of them, and tell since when the oldest one waits to be prepared. Use order_facets to count orders instead.",
      },
    },
    async ({ query, organizationId }) =>
      await fulfillmentService.facets({ ...query, organizationId }),
  )
  .patch(
    "/:id",
    {
      member: true,
      params: uuidGuard,
      body: FulfillmentModel.patchBody,
      response: { 200: FulfillmentModel.fulfillmentResult },
      mcp: {
        name: "update_fulfillment",
        description:
          "Move one parcel of a paid order a step forward: PENDING to PREPARED (packed: its stock leaves the shelf), PREPARED to SHIPPED with its trackingNumber (emails the customer), SHIPPED to DELIVERED. Parcel ids come from list_fulfillments or get_order.",
      },
    },
    async ({ params, body, organizationId, invalidate }) => {
      const outcome = await fulfillmentService.patch({
        ...params,
        step: body,
        organizationId,
      });
      if (!(outcome instanceof Error)) {
        invalidate("/fulfillments");
        invalidate("/fulfillments/facets");
        invalidate("/orders");
        invalidate("/orders/facets");
        if (body.status === "PREPARED") {
          invalidate("/inventories");
          invalidate("/inventories/facets");
          invalidate("/inventories/:id");
          invalidate("/inventories/:id/levels");
          invalidate("/inventories/assembly/:variantId");
        }
      }
      return outcome;
    },
  );
