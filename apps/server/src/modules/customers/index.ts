import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia } from "elysia";

import { TAKE_MAX } from "../constants";
import { mcpPlugin } from "../mcp/tools";
import { t, uuidGuard } from "../shared";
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
  .use(furinInvalidate())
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
          "List the customers of this merchant, each with their paid orders, what they spent per currency, their last order and their account on the merchant's sites (null for a guest who only paid). Search by name or email, filter by orders or by joined in the last 30 days, sort by spend in one currency (currency) or by last order. A customer's orders: list_orders with customerId.",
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
  )
  .delete(
    "/:id",
    {
      member: "session",
      body: CustomerModel.forgetBody,
      response: { 200: CustomerModel.forgotten },
      detail: {
        description:
          "Forget a customer who asked the merchant to erase their data, from the dashboard only, by an owner who types their email again: their name, their email, their account with its password, Google, sessions and codes, their carts and what their orders never paid held of them go at once, and an email tells them. Their paid orders stay, with the buyer they were placed by, as the law requires, and so do their withdrawals. Refused while one of their orders awaits its payment (CUSTOMER_ORDER_AWAITING_PAYMENT, with the order numbers to cancel first).",
      },
    },
    async ({ body, invalidate, params, organizationId, role, user }) => {
      invalidate("/customers");
      invalidate("/orders");
      return await customerService.forget({
        ...body,
        ...params,
        organizationId,
        role,
        userId: user.id,
      });
    },
  );
