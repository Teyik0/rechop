import { EDGE_COUNTRY_HEADER } from "@rechop/server/client";
import { env } from "@rechop/server/lib/env";
import { shopperIp } from "@rechop/server/lib/shopper-ip";
import {
  betterAuthPlugin,
  delegatedUsers,
} from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import * as OrderModel from "../orders/model";
import { storePlugin } from "../stores/plugin";
import * as CartModel from "./model";
import { cartService } from "./service";

const storeCartRouter = new Elysia({
  normalize: false,
  name: "store-cart",
  prefix: "/stores/:storeId/cart",
  tags: ["Cart"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(storePlugin)
  .use(mcpPlugin)
  .get(
    "/",
    {
      access: "login",
      storeLocale: true,
      query: CartModel.cartQuery,
      response: { 200: CartModel.cart },
      mcp: {
        name: "get_cart",
        audience: ["shop"],
        description:
          "Return the user's cart priced now: lines with their id, the choices of a pack with choices (selections, each surcharge included in unitPrice) and their issue (UNAVAILABLE, INSUFFICIENT_STOCK, CHOICE_INCOMPLETE when the pack changed and the line must be chosen again, CHOICE_UNAVAILABLE when a chosen item is no longer for sale or out of stock) and, on INSUFFICIENT_STOCK, the quantity still available, the discount code, why it does not apply and the amount of eligible items still missing (0: add any eligible item), totals, all in the smallest unit of the cart's currency, shipping (the country the cart is priced for and its rate; pass country, an ISO code such as FR, for another one) and blockedBy, the reason checkout would refuse (null when ready).",
      },
    },
    async ({ query, request, set, shop, user }) => {
      set.headers["cache-control"] = "private, no-store";
      return await cartService.get({
        ...query,
        near: request.headers.get(EDGE_COUNTRY_HEADER),
        organizationId: shop.organizationId,
        storeId: shop.id,
        userId: user.id,
      });
    },
  )
  .patch(
    "/",
    {
      access: "login",
      body: CartModel.patchBody,
      storeLocale: true,
      query: CartModel.cartQuery,
      response: { 200: CartModel.cart },
      mcp: {
        name: "update_cart",
        audience: ["shop"],
        description:
          "Change the user's cart in one call. items.add adds units: an item with the same variant and the same choices as a line raises its quantity, any other becomes a new line. For a pack with choices (get_product shows choice: true), send selections: for every slot with several options or a collection, the optionIds picked with their quantities summing to the slot quantity, and for a collection option the picked variantId. items.set gives the total quantity wanted for a line, by its id from get_cart (not an increment); items.remove drops lines by id; discountCode applies a code the user gave you, null removes it. All or nothing: a variant not for sale or short of stock refuses the whole call, and every wrong line id or choice is listed in details.problems. Unknown, used up or already used codes are refused; a code that does not fit the lines yet is kept with its problem. Code attempts are rate limited: never guess codes.",
      },
    },
    async ({ body, query, shop, user, request, server }) =>
      await cartService.patch({
        ...body,
        ...query,
        near: request.headers.get(EDGE_COUNTRY_HEADER),
        organizationId: shop.organizationId,
        storeId: shop.id,
        userId: user.id,
        addedBy: delegatedUsers.get(request)?.agent.id ?? null,
        ip: shopperIp(
          request,
          server,
          env.PROXY_SECRET,
          env.BEHIND_EDGE === "1",
        ),
      }),
  )
  .post(
    "/merge",
    {
      access: "login",
      body: CartModel.itemsBody,
      storeLocale: true,
      query: CartModel.cartQuery,
      response: { 200: CartModel.mergeResult },
    },
    async ({ body, query, request, shop, user }) =>
      await cartService.merge({
        ...body,
        ...query,
        near: request.headers.get(EDGE_COUNTRY_HEADER),
        organizationId: shop.organizationId,
        storeId: shop.id,
        userId: user.id,
      }),
  )
  .post(
    "/quote",
    {
      access: "optional",
      body: CartModel.itemsBody,
      storeLocale: true,
      query: CartModel.cartQuery,
      response: { 200: CartModel.cart },
    },
    async ({ body, query, request, shop }) =>
      await cartService.quote({
        ...body,
        ...query,
        near: request.headers.get(EDGE_COUNTRY_HEADER),
        organizationId: shop.organizationId,
        storeId: shop.id,
      }),
  );

const accountCartRouter = new Elysia({
  normalize: false,
  name: "account-cart",
  prefix: "/account/cart",
  tags: ["Cart"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(storePlugin)
  .post(
    "/checkout",
    {
      access: "login",
      originStore: true,
      body: CartModel.checkoutBody,
      response: { 201: OrderModel.checkoutResult },
    },
    async ({ body, user, request, server, shop }) =>
      await cartService.checkout({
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
  );

export const cartRouter = new Elysia({ normalize: false, name: "cart" })
  .use(storeCartRouter)
  .use(accountCartRouter);
