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
        locationId: undefined,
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
          'List orders. Use for order questions; use get_order only with an id from it. Amounts are in the smallest unit of the currency of each order, such as cents. Examples: { status: ["PAID"], period: "30d" }; what one location has to prepare, oldest first: { locationId, shipping: ["PENDING"], sortDir: "asc" }.',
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
          "Count orders by status and shipping (their least advanced parcel) over an optional period, for one store, one location or all of them. With locationId, each step counts the orders with a parcel there at that step, so an order with two parcels there can count twice. toPrepare, toShip, inTransit and oldestToPrepare are the current backlog of paid orders and ignore the period. Use for aggregates, not a single order. Revenue comes per currency, never converted.",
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
        description:
          "Return one order by id, with its parcels (fulfillments): what each holds, where it leaves from, its status and tracking number. Use after list_orders.",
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
          "Close an order: PENDING to CANCELLED (closes its Stripe checkout), PAID to REFUNDED (refunds the customer in full through Stripe and puts the stock of the parcels not shipped yet back on sale). Confirm with the user before refunding. Preparing and shipping move its parcels: update_fulfillment.",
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
    "/:id/fulfillments/:fulfillmentId",
    {
      member: true,
      params: OrderModel.fulfillmentParams,
      body: OrderModel.fulfillmentStep,
      response: { 200: OrderModel.orderResult },
      mcp: {
        name: "update_fulfillment",
        description:
          "Move one parcel of a paid order a step forward: PENDING to PREPARED (packed: its stock leaves the shelf), PREPARED to SHIPPED with its trackingNumber (emails the customer), SHIPPED to DELIVERED. id is the order's, fulfillmentId the parcel's: both come from list_orders or get_order. Returns the order.",
      },
    },
    async ({ params, body, organizationId, invalidate }) => {
      invalidate("/orders");
      invalidate("/orders/facets");
      if (body.status === "PREPARED") {
        invalidate("/inventories");
        invalidate("/inventories/facets");
        invalidate("/inventories/:id");
        invalidate("/inventories/:id/levels");
        invalidate("/inventories/assembly/:variantId");
      }
      return await orderService.updateFulfillment({
        ...params,
        step: body,
        organizationId,
      });
    },
  )
  .post(
    "/:id/fulfillments/:fulfillmentId/move",
    {
      member: true,
      params: OrderModel.fulfillmentParams,
      body: OrderModel.moveBody,
      response: { 200: OrderModel.orderResult },
      mcp: {
        name: "move_fulfillment",
        description:
          'Have another location prepare one parcel of a paid order, or some of its items, when its own cannot (item missing, location closed). Only a PENDING or PREPARED parcel moves: its stock is freed there, back on the shelf if it was PREPARED, and reserved at the new location, where the items join the parcel already PENDING for this order or make a new one, always to prepare. Refused with LOCATION_LACKS_STOCK, which lists what is missing, when the new location has too little free stock. Every parcel whose content changed gets a new id, the one left behind too: read them in the order returned. Example: { id, fulfillmentId, locationId: "<list_locations id>", items: ["<orderItemId>"] }; leave items out to move the whole parcel.',
      },
    },
    async ({ params, body, organizationId, invalidate }) => {
      invalidate("/orders");
      invalidate("/orders/facets");
      invalidate("/products");
      invalidate("/stores/:storeId/products");
      invalidate("/products/facets");
      invalidate("/inventories");
      invalidate("/inventories/facets");
      invalidate("/inventories/:id");
      invalidate("/inventories/:id/levels");
      invalidate("/inventories/assembly/:variantId");
      return await orderService.moveFulfillment({
        ...params,
        to: body,
        organizationId,
      });
    },
  );
