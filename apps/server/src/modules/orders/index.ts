import { env } from "@rechop/server/lib/env";
import { shopperIp } from "@rechop/server/lib/shopper-ip";
import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import { uuidGuard } from "../shared";
import { ShopOriginRequired } from "../stores/errors";
import { storePlugin } from "../stores/plugin";
import { forShopper } from "./helpers/queries";
import * as OrderModel from "./model";
import { orderService } from "./service";

const visibility = ({
  organizationId,
  user,
  shopper,
}: {
  organizationId: string | null;
  user: { id: string };
  shopper: { id: string; organizationId: string } | undefined;
}) => {
  if (organizationId) {
    return { organizationId };
  }
  return shopper
    ? {
        organizationId: shopper.organizationId,
        storeId: shopper.id,
        userId: user.id,
      }
    : new ShopOriginRequired();
};

export const ordersRouter = new Elysia({
  normalize: false,
  name: "orders",
  prefix: "/orders",
  tags: ["Orders"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(storePlugin)
  .use(furinInvalidate())
  .use(mcpPlugin)
  .post(
    "/checkout",
    {
      access: "login",
      originStore: true,
      body: OrderModel.checkoutBody,
      response: {
        201: OrderModel.checkoutResult,
      },
    },
    async ({ body, user, request, server, shop }) =>
      await orderService.createCheckout({
        ...body,
        organizationId: shop.organizationId,
        storeId: shop.id,
        userId: user.id,
        ip: shopperIp(
          request,
          server,
          env.PROXY_SECRET,
          env.BEHIND_EDGE === "1",
        ),
        origin: shop.origin,
      }),
  )
  .get(
    "/",
    {
      access: "login",
      shopperStore: true,
      query: OrderModel.getQuery,
      response: { 200: OrderModel.listResult },
      mcp: {
        name: "list_orders",
        description:
          'List orders. Use for order questions; use get_order only with an id from it. Amounts are in the smallest unit of the currency of each order, such as cents. Example: { status: ["PAID"], period: "30d" }.',
      },
    },
    async ({ query, organizationId, user, shopper }) => {
      const scope = visibility({ organizationId, user, shopper });
      if (scope instanceof Error) {
        return scope;
      }
      const orders = await orderService.get({ ...query, ...scope });
      return organizationId ? orders : orders.map(forShopper);
    },
  )
  .get(
    "/facets",
    {
      member: true,
      query: OrderModel.facetsQuery,
      response: { 200: OrderModel.facets },
      mcp: {
        name: "order_facets",
        description:
          "Count orders by status and shipping over an optional period (toShipInPeriod too). toFulfil, toShip, inTransit and oldestToFulfil are the current backlog and ignore the period. Use for aggregates, not a single order. Revenue comes per currency, never converted.",
      },
    },
    async ({ query, organizationId }) =>
      await orderService.facets({ ...query, organizationId }),
  )
  .get(
    "/revenue",
    {
      member: true,
      query: OrderModel.revenueQuery,
      response: { 200: OrderModel.revenue },
      mcp: {
        name: "revenue",
        description:
          "Revenue for a period, one series per currency (never converted, in its smallest unit): one entry per day (revenue and paid orders) plus the previous period's total. Use for money totals and daily trends; to compare two periods day by day, take one period covering both (90 days at most) and split its days, since the previous period comes as a total only. Use order_facets for counts and delays.",
      },
    },
    async ({ query, organizationId }) =>
      await orderService.revenue({ ...query, organizationId }),
  )
  .guard({ schema: "merge", params: uuidGuard })
  .get(
    "/:id",
    {
      access: "login",
      shopperStore: true,
      response: { 200: OrderModel.orderResult },
      mcp: {
        name: "get_order",
        description: "Return one order by id. Use after list_orders.",
      },
    },
    async ({ params, organizationId, user, shopper }) => {
      const scope = visibility({ organizationId, user, shopper });
      if (scope instanceof Error) {
        return scope;
      }
      const order = await orderService.getById({ ...params, ...scope });
      return organizationId || order instanceof Error
        ? order
        : forShopper(order);
    },
  )
  .patch(
    "/:id/status",
    {
      member: true,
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
    async ({ params, body, organizationId, invalidate }) => {
      invalidate("/orders");
      invalidate("/orders/facets");
      invalidate("/orders/revenue");
      invalidate("/products");
      invalidate("/stores/:storeId/products");
      invalidate("/products/facets");
      invalidate("/inventories");
      invalidate("/inventories/facets");
      invalidate("/inventories/:id");
      invalidate("/inventories/:id/levels");
      invalidate("/inventories/assembly/:variantId");
      return await orderService.updateStatus({
        ...params,
        ...body,
        organizationId,
      });
    },
  )
  .patch(
    "/:id/shipping",
    {
      member: true,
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
    async ({ params, body, organizationId, invalidate }) => {
      invalidate("/orders");
      invalidate("/orders/facets");
      return await orderService.updateShipping({
        ...params,
        ...body,
        organizationId,
      });
    },
  );
