import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import { t, TAKE_MAX, uuidGuard } from "../shared";
import * as CustomerModel from "./model";
import { customerService } from "./service";

export const customerRouter = new Elysia({
  normalize: false,
  name: "customers",
  prefix: "/customers",
  tags: ["Customers"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(mcpPlugin)
  .get(
    "/",
    {
      member: true,
      query: CustomerModel.getQuery,
      response: {
        200: t.Array(CustomerModel.customerResult, { maxItems: TAKE_MAX }),
      },
      mcp: {
        name: "list_customers",
        description:
          "List the customers of this merchant, each with their paid orders, what they spent per currency and their last order. Search by name or email, filter by orders or by joined in the last 30 days, sort by spend in one currency (currency) or by last order. A customer's orders: list_orders with customerId.",
      },
    },
    async ({ query, organizationId }) =>
      await customerService.get({ ...query, organizationId }),
  )
  .get(
    "/facets",
    {
      member: true,
      query: CustomerModel.facetsQuery,
      response: { 200: CustomerModel.facets },
      mcp: {
        name: "customer_facets",
        description:
          "Count customers: all of them, with and without a paid order, and joined in the last 30 days.",
      },
    },
    async ({ query, organizationId }) =>
      await customerService.facets({ ...query, organizationId }),
  )
  .guard({ schema: "merge", params: uuidGuard })
  .get(
    "/:id",
    {
      member: true,
      response: { 200: CustomerModel.customerResult },
    },
    async ({ params, organizationId }) =>
      await customerService.getById({ ...params, organizationId }),
  );
