import type { User } from "@spice-world/server/plugins/auth.plugin";
import {
  betterAuthPlugin,
  isAdmin,
} from "@spice-world/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@spice-world/server/plugins/drizzle.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia } from "elysia";

import { uuidGuard } from "../shared";
import * as OrderModel from "./model";
import { orderService } from "./service";

const visibility = (user: User) => (isAdmin(user) ? {} : { userId: user.id });

export const ordersRouter = new Elysia({
  name: "orders",
  prefix: "/orders",
  tags: ["Orders"],
})
  .use(drizzleErrorPlugin)
  .use(betterAuthPlugin)
  .use(furinInvalidate())
  .post(
    "/checkout",
    {
      access: "login",
      body: OrderModel.checkoutBody,
      response: {
        201: OrderModel.checkoutResult,
      },
    },
    async ({ body, user }) =>
      await orderService.createCheckout({ ...body, userId: user.id }),
  )
  .get(
    "/",
    {
      access: "login",
      query: OrderModel.getQuery,
      response: { 200: OrderModel.listResult },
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
    },
    async ({ query }) => await orderService.facets(query),
  )
  .get(
    "/revenue",
    {
      access: "admin",
      query: OrderModel.revenueQuery,
      response: { 200: OrderModel.revenue },
    },
    async ({ query }) => await orderService.revenue(query),
  )
  .guard({ schema: "merge", params: uuidGuard })
  .get(
    "/:id",
    {
      access: "login",
      response: { 200: OrderModel.orderResult },
    },
    async ({ params, user }) =>
      await orderService.getById({ ...params, ...visibility(user) }),
  )
  .patch(
    "/:id/status",
    {
      access: "admin",
      body: OrderModel.updateStatusBody,
      response: {
        200: OrderModel.orderResult,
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
    },
    async ({ params, body, invalidate }) => {
      invalidate("/orders");
      invalidate("/orders/facets");
      return await orderService.updateShipping({ ...params, ...body });
    },
  );
