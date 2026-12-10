import { env } from "@spice-world/server/lib/env";
import { shopperIp } from "@spice-world/server/lib/shopper-ip";
import { sync } from "@spice-world/server/lib/sync";
import type { User } from "@spice-world/server/plugins/auth.plugin";
import {
  betterAuthPlugin,
  isAdmin,
  requestOrigin,
} from "@spice-world/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@spice-world/server/plugins/drizzle.plugin";
import { furinSync } from "@teyik0/furin/sync";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import { uuidGuard } from "../shared";
import { ORDER_READS, STOCK_READS } from "./constants";
import * as OrderModel from "./model";
import { orderService } from "./service";

const visibility = (user: User) => (isAdmin(user) ? {} : { userId: user.id });

export const ordersRouter = new Elysia({
  normalize: false,
  name: "orders",
  prefix: "/orders",
  tags: ["Orders"],
})
  .use(drizzleErrorPlugin)
  .use(betterAuthPlugin)
  .use(furinSync(sync))
  .use(mcpPlugin)
  .post(
    "/checkout",
    {
      access: "login",
      body: OrderModel.checkoutBody,
      response: {
        201: OrderModel.checkoutResult,
      },
    },
    async ({ body, user, request, server, invalidate, mutation }) => {
      for (const read of [...ORDER_READS, ...STOCK_READS]) {
        invalidate(read);
      }
      return await orderService.createCheckout(mutation, {
        ...body,
        userId: user.id,
        ip: shopperIp(
          request,
          server,
          env.PROXY_SECRET,
          env.BEHIND_EDGE === "1",
        ),
        origin: requestOrigin(request),
      });
    },
  )
  .get(
    "/",
    {
      access: "login",
      query: OrderModel.getQuery,
      response: { 200: OrderModel.listResult },
      mcp: {
        name: "list_orders",
        description:
          'List orders. Use for order questions; use get_order only with an id from it. Amounts are in euro cents. Example: { status: ["PAID"], period: "30d" }.',
      },
    },
    async ({ query, user }) =>
      await orderService.get({ ...query, ...visibility(user) }),
  )
  .get(
    "/facets",
    {
      access: "admin",
      query: OrderModel.facetsQuery,
      response: { 200: OrderModel.facets },
      mcp: {
        name: "order_facets",
        description:
          "Count orders by status and shipping over an optional period (toShipInPeriod too). toFulfil, toShip, inTransit and oldestToFulfil are the current backlog and ignore the period. Use for aggregates, not a single order. Revenue is in euro cents.",
      },
    },
    async ({ query }) => await orderService.facets(query),
  )
  .get(
    "/revenue",
    {
      access: "admin",
      query: OrderModel.revenueQuery,
      response: { 200: OrderModel.revenue },
      mcp: {
        name: "revenue",
        description:
          "Revenue for a period, in euro cents: one entry per day (revenue and paid orders) plus the previous period's total. Use for money totals and daily trends; to compare two periods day by day, take one period covering both (90 days at most) and split its days, since the previous period comes as a total only. Use order_facets for counts and delays.",
      },
    },
    async ({ query }) => await orderService.revenue(query),
  )
  .guard({ schema: "merge", params: uuidGuard })
  .get(
    "/:id",
    {
      access: "login",
      response: { 200: OrderModel.orderResult },
      mcp: {
        name: "get_order",
        description: "Return one order by id. Use after list_orders.",
      },
    },
    async ({ params, user }) =>
      await orderService.getById({ ...params, ...visibility(user) }),
  )
  .patch(
    "/:id/status",
    {
      access: "admin",
      idempotent: false,
      body: OrderModel.updateStatusBody,
      response: {
        200: OrderModel.orderResult,
      },
      mcp: {
        name: "update_order_status",
        description:
          "Move an order: PENDING to CANCELLED (closes its Stripe checkout), PAID to FULFILLED, PAID or FULFILLED to REFUNDED (refunds the customer through Stripe). Confirm with the user before refunding.",
        destructive: true,
      },
    },
    async ({ params, body, invalidate }) => {
      invalidate("/orders");
      invalidate("/orders/facets");
      invalidate("/orders/revenue");
      invalidate("/products");
      invalidate("/products/facets");
      invalidate("/inventories");
      invalidate("/inventories/facets");
      return await orderService.updateStatus({ ...params, ...body });
    },
  )
  .patch(
    "/:id/shipping",
    {
      access: "admin",
      body: OrderModel.updateShippingBody,
      response: {
        200: OrderModel.orderResult,
      },
      mcp: {
        name: "update_order_shipping",
        description:
          "Mark a fulfilled order SHIPPED with its trackingNumber, then DELIVERED.",
      },
    },
    async ({ params, body, invalidate, mutation }) => {
      invalidate("/orders");
      invalidate("/orders/facets");
      return await orderService.updateShipping(mutation, {
        ...params,
        ...body,
      });
    },
  );
