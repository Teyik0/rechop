import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia } from "elysia";

import { SessionRequired } from "../customer-accounts/errors";
import { mcpPlugin } from "../mcp/tools";
import { uuidGuard } from "../shared";
import { originRefusal, storePlugin } from "../stores/plugin";
import * as OrderModel from "./model";
import { orderService } from "./service";

export const storeOrdersRouter = new Elysia({
  normalize: false,
  name: "store-orders",
  prefix: "/stores/:storeId/orders",
  tags: ["Orders"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(storePlugin)
  .get(
    "/",
    {
      access: "guest",
      customerIfAny: true,
      query: OrderModel.shopperQuery,
      response: { 200: OrderModel.shopperOrders },
      detail: {
        operationId: "list_account_orders",
        "x-public-customer": "required",
        description:
          "The orders a signed-in customer paid in this store, the latest first, those bought with their email before they had an account included (guest: true): each says where it stands, what it holds and whether it is still withdrawable.",
      },
    },
    async ({ customer, query, request, set, shop, staleToken, user }) => {
      set.headers["cache-control"] = "private, no-store";
      const placed = {
        ...query,
        organizationId: shop.organizationId,
        storeId: shop.id,
      };
      if (customer) {
        return await orderService.placedBy({
          ...placed,
          customerId: customer.id,
        });
      }
      if (staleToken || !user) {
        return new SessionRequired();
      }
      return (
        (await originRefusal(request, shop.id)) ??
        (await orderService.placedBy({ ...placed, userId: user.id }))
      );
    },
  );

export const ordersRouter = new Elysia({
  normalize: false,
  name: "orders",
  prefix: "/orders",
  tags: ["Orders"],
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
      query: OrderModel.getQuery,
      response: { 200: OrderModel.listResult },
      mcp: {
        name: "list_orders",
        description:
          'List orders. Use for order questions; use get_order only with an id from it. Amounts are in the smallest unit of the currency of each order, such as cents. Examples: { status: ["PAID"], period: "30d" }; what one location has to prepare, oldest first: { locationId, shipping: ["PENDING"], sortDir: "asc" }; what to prepare first, by the time customers come (pickupAt) or two days after the payment of an order to ship: { shipping: ["PENDING"], sortBy: "due", sortDir: "asc" }; orders ready for their customer to collect: { delivery: "PICKUP", shipping: ["PREPARED"] }.',
      },
    },
    async ({ query, organizationId }) =>
      await orderService.get({ ...query, organizationId }),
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
          "Count orders by status and shipping (their least advanced parcel) over an optional period, for one store, one location or all of them. With locationId, each step counts the orders with a parcel there at that step, so an order with two parcels there can count twice. toPrepare, toShip, toPickUp, inTransit, oldestToPrepare, lastToPrepare and lateToPrepare are the current backlog of paid orders and ignore the period. Use for aggregates, not a single order. Revenue comes per currency, never converted.",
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
          "Revenue for a period, one series per currency (never converted, in its smallest unit): one entry per day (revenue and paid orders) plus the previous period's total. Refunds, partial ones included, and lost disputes are taken off the day the order was placed. Use for money totals and daily trends; to compare two periods day by day, take one period covering both (90 days at most) and split its days, since the previous period comes as a total only. Use order_facets for counts and delays.",
      },
    },
    async ({ query, organizationId }) =>
      await orderService.revenue({ ...query, organizationId }),
  )
  .get(
    "/eu-sales",
    {
      member: true,
      response: { 200: OrderModel.euSales },
      mcp: {
        name: "eu_sales",
        description:
          "What the merchant sold and shipped to consumers in other EU countries, without VAT, this calendar year and the one before, against the EU-wide limit of 10,000 € above which the VAT of each customer's country is due. Paid orders in euros through Rechop only, refunds taken off: sales on other channels and in other currencies count for the limit too, so ask the user about them.",
      },
    },
    async ({ organizationId }) => await orderService.euSales(organizationId),
  )
  .guard({ schema: "merge", params: uuidGuard })
  .get(
    "/:id",
    {
      member: true,
      response: { 200: OrderModel.orderResult },
      mcp: {
        name: "get_order",
        description:
          "Return one order by id, with its parcels (fulfillments): what each holds, where it leaves from, its status and tracking number. Use after list_orders.",
      },
    },
    async ({ params, organizationId }) =>
      await orderService.getById({ ...params, organizationId }),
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
          "Close an order: PENDING to CANCELLED (closes its Stripe checkout), PAID to REFUNDED (refunds the customer all that is left of the payment through Stripe and puts the stock of the parcels not shipped yet back on sale). Confirm with the user before refunding. Preparing and shipping move its parcels: update_fulfillment.",
        destructive: true,
      },
    },
    async ({ params, body, organizationId, invalidate }) => {
      invalidate("/orders");
      invalidate("/orders/facets");
      invalidate("/orders/revenue");
      invalidate("/customers");
      invalidate("/customers/facets");
      invalidate("/customers/:id");
      invalidate("/products");
      invalidate("/stores/:storeId/products");
      invalidate("/products/facets");
      invalidate("/inventories");
      invalidate("/inventories/facets");
      invalidate("/locations");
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
          "Move one parcel of a paid order a step forward: PENDING to PREPARED (packed: its stock leaves the shelf), PREPARED to SHIPPED with its trackingNumber (emails the customer), SHIPPED to DELIVERED. An order the customer collects (delivery PICKUP) goes from PREPARED (ready: emails the customer where to come) to DELIVERED (collected), never SHIPPED. id is the order's, fulfillmentId the parcel's: both come from list_orders or get_order. Returns the order.",
      },
    },
    async ({ params, body, organizationId, invalidate }) => {
      invalidate("/orders");
      invalidate("/orders/facets");
      invalidate("/locations");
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
    "/:id/emails",
    {
      member: true,
      response: { 200: OrderModel.orderResult },
      mcp: {
        name: "send_order_emails",
        description:
          "Send again the emails of one order that did not leave: its confirmation when notEmailed is true on the order, the tracking number, or that it is ready to collect, of each parcel whose notEmailed is true, the new order to the location of each parcel whose notAlerted is true, the receipt of each withdrawal whose notEmailed is true, even one held because too many withdrawals came from its email that day. Only what is missing leaves, so with nothing missing it does nothing. Returns the order, or ORDER_EMAIL_NOT_SENT when one of them still cannot be sent: the merchant then writes to customer.email, to the email of the withdrawal for its receipt, or corrects the alertEmail of the location (update_location).",
      },
    },
    async ({ params, organizationId, invalidate }) => {
      invalidate("/orders");
      invalidate("/orders/facets");
      invalidate("/orders/revenue");
      invalidate("/customers");
      invalidate("/customers/facets");
      invalidate("/customers/:id");
      invalidate("/products");
      invalidate("/stores/:storeId/products");
      invalidate("/products/facets");
      invalidate("/inventories");
      invalidate("/inventories/facets");
      invalidate("/locations");
      invalidate("/inventories/:id");
      invalidate("/inventories/:id/levels");
      invalidate("/inventories/assembly/:variantId");
      return await orderService.sendEmails({ ...params, organizationId });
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
          'Have another location prepare one parcel of a paid order, or some of its items, when its own cannot (item missing, location closed). An order the customer collects never moves (PICKUP_NOT_MOVABLE). Only a PENDING or PREPARED parcel moves: its stock is freed there, back on the shelf if it was PREPARED, and reserved at the new location, where the items join the parcel already PENDING for this order or make a new one, always to prepare, and the new location is emailed when it has an alertEmail. Refused with LOCATION_LACKS_STOCK, which lists what is missing, when the new location has too little free stock, and with MOVE_VAT_NOT_COMPUTED when the order carries VAT and that location is outside mainland France and Monaco. Every parcel whose content changed gets a new id, the one left behind too: read them in the order returned. Example: { id, fulfillmentId, locationId: "<list_locations id>", items: ["<orderItemId>"] }; leave items out to move the whole parcel.',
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
      invalidate("/locations");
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
