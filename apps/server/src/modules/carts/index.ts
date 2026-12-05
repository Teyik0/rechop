import { env } from "@spice-world/server/lib/env";
import { shopperIp } from "@spice-world/server/lib/shopper-ip";
import {
  betterAuthPlugin,
  delegatedUsers,
} from "@spice-world/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@spice-world/server/plugins/drizzle.plugin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import * as OrderModel from "../orders/model";
import * as CartModel from "./model";
import { cartService } from "./service";

export const cartRouter = new Elysia({
  normalize: false,
  name: "cart",
  prefix: "/account/cart",
  tags: ["Cart"],
})
  .use(drizzleErrorPlugin)
  .use(betterAuthPlugin)
  .use(mcpPlugin)
  .get(
    "/",
    {
      access: "login",
      response: { 200: CartModel.cart },
      mcp: {
        name: "get_cart",
        audience: ["shop"],
        description:
          "Return the user's cart priced now: lines with their issue (UNAVAILABLE, INSUFFICIENT_STOCK), the discount code and why it does not apply, totals in euro cents, and blockedBy, the reason checkout would refuse (null when ready).",
      },
    },
    async ({ set, user }) => {
      set.headers["cache-control"] = "private, no-store";
      return await cartService.get(user.id);
    },
  )
  .put(
    "/items/:variantId",
    {
      access: "login",
      params: CartModel.itemParams,
      body: CartModel.setItemBody,
      response: { 200: CartModel.cart },
      mcp: {
        name: "set_cart_item",
        audience: ["shop"],
        description:
          "Set the quantity of a variant in the user's cart, adding the line if needed. Idempotent: pass the total quantity wanted, not an increment. Refused when the variant is not for sale or its stock is short.",
      },
    },
    async ({ params, body, user, request }) =>
      await cartService.setItem({
        ...params,
        ...body,
        userId: user.id,
        addedBy: delegatedUsers.get(request)?.agent.id ?? null,
      }),
  )
  .delete(
    "/items/:variantId",
    {
      access: "login",
      params: CartModel.itemParams,
      response: { 200: CartModel.cart },
      mcp: {
        name: "remove_cart_item",
        audience: ["shop"],
        description: "Remove a variant from the user's cart.",
      },
    },
    async ({ params, user }) =>
      await cartService.removeItem({ ...params, userId: user.id }),
  )
  .put(
    "/discount",
    {
      access: "login",
      body: CartModel.discountBody,
      response: { 200: CartModel.cart },
      mcp: {
        name: "apply_discount_code",
        audience: ["shop"],
        description:
          "Apply a discount code the user gave you to their cart. Unknown, used up or already used codes are refused; a code that does not fit the current lines is kept and its problem shown. Attempts are rate limited: never guess codes.",
      },
    },
    async ({ body, user, request, server }) =>
      await cartService.setDiscount({
        ...body,
        userId: user.id,
        ip: shopperIp(
          request,
          server,
          env.PROXY_SECRET,
          env.BEHIND_EDGE === "1",
        ),
      }),
  )
  .delete(
    "/discount",
    {
      access: "login",
      response: { 200: CartModel.cart },
      mcp: {
        name: "remove_discount_code",
        audience: ["shop"],
        description: "Remove the discount code from the user's cart.",
      },
    },
    async ({ user }) => await cartService.removeDiscount(user.id),
  )
  .post(
    "/merge",
    {
      access: "login",
      body: CartModel.mergeBody,
      response: { 200: CartModel.mergeResult },
    },
    async ({ body, user }) =>
      await cartService.merge({ ...body, userId: user.id }),
  )
  .post(
    "/checkout",
    {
      access: "login",
      body: CartModel.checkoutBody,
      response: { 201: OrderModel.checkoutResult },
    },
    async ({ body, user, request, server }) =>
      await cartService.checkout({
        ...body,
        userId: user.id,
        ip: shopperIp(
          request,
          server,
          env.PROXY_SECRET,
          env.BEHIND_EDGE === "1",
        ),
      }),
  );
