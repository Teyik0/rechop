import { env } from "@spice-world/server/lib/env";
import { shopperIp } from "@spice-world/server/lib/shopper-ip";
import { sync } from "@spice-world/server/lib/sync";
import {
  betterAuthPlugin,
  delegatedUsers,
  requestOrigin,
} from "@spice-world/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@spice-world/server/plugins/drizzle.plugin";
import { furinSync } from "@teyik0/furin/sync";
import { Elysia } from "elysia";

import * as LocaleModel from "../locales/model";
import { localePlugin } from "../locales/plugin";
import { mcpPlugin } from "../mcp/tools";
import { ORDER_READS, STOCK_READS } from "../orders/constants";
import * as OrderModel from "../orders/model";
import * as CartModel from "./model";
import { cartService } from "./service";

const accountCartRouter = new Elysia({
  normalize: false,
  name: "account-cart",
  prefix: "/account/cart",
  tags: ["Cart"],
})
  .use(drizzleErrorPlugin)
  .use(betterAuthPlugin)
  .use(localePlugin)
  .use(furinSync(sync))
  .use(mcpPlugin)
  .get(
    "/",
    {
      access: "login",
      liveLocale: true,
      query: LocaleModel.localeQuery,
      response: { 200: CartModel.cart },
      mcp: {
        name: "get_cart",
        audience: ["shop"],
        description:
          "Return the user's cart priced now: lines with their id, the choices of a pack with choices (selections, each priceDelta included in unitPrice) and their issue (UNAVAILABLE, INSUFFICIENT_STOCK, BUNDLE_ONLY, CHOICE_INCOMPLETE when the pack changed and the line must be chosen again, CHOICE_UNAVAILABLE when a chosen item is no longer for sale or out of stock) and, on INSUFFICIENT_STOCK, the quantity still available, the discount code, why it does not apply and the euro cents of eligible items still missing (0: add any eligible item), totals in euro cents, and blockedBy, the reason checkout would refuse (null when ready).",
      },
    },
    async ({ query, set, user }) => {
      set.headers["cache-control"] = "private, no-store";
      return await cartService.get({ ...query, userId: user.id });
    },
  )
  .patch(
    "/",
    {
      access: "login",
      body: CartModel.patchBody,
      liveLocale: true,
      query: LocaleModel.localeQuery,
      response: { 200: CartModel.cart },
      mcp: {
        name: "update_cart",
        audience: ["shop"],
        description:
          "Change the user's cart in one call. items.add adds units: an item with the same variant and the same choices as a line raises its quantity, any other becomes a new line. For a pack with choices (get_product shows choice: true), send selections: for every slot with several options or a collection, the optionIds picked with their quantities summing to the slot quantity, and for a collection option the picked variantId. items.set gives the total quantity wanted for a line, by its id from get_cart (not an increment); items.remove drops lines by id; discountCode applies a code the user gave you, null removes it. All or nothing: a variant not for sale or short of stock refuses the whole call, and every wrong line id or choice is listed in details.problems. Unknown, used up or already used codes are refused; a code that does not fit the lines yet is kept with its problem. Code attempts are rate limited: never guess codes.",
      },
    },
    async ({ body, query, user, request, server, mutation }) =>
      await cartService.patch(mutation, {
        ...body,
        ...query,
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
      liveLocale: true,
      query: LocaleModel.localeQuery,
      response: { 200: CartModel.mergeResult },
    },
    async ({ body, query, user, invalidate, mutation }) => {
      invalidate("/account/cart");
      return await cartService.merge(mutation, {
        ...body,
        ...query,
        userId: user.id,
      });
    },
  )
  .post(
    "/checkout",
    {
      access: "login",
      body: CartModel.checkoutBody,
      response: { 201: OrderModel.checkoutResult },
    },
    async ({ body, user, request, server, invalidate, mutation }) => {
      for (const read of [...ORDER_READS, ...STOCK_READS]) {
        invalidate(read);
      }
      return await cartService.checkout(mutation, {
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
  );

const quoteRouter = new Elysia({
  normalize: false,
  name: "cart-quote",
  prefix: "/cart",
  tags: ["Cart"],
})
  .use(drizzleErrorPlugin)
  .use(betterAuthPlugin)
  .use(localePlugin)
  .post(
    "/quote",
    {
      access: "optional",
      body: CartModel.itemsBody,
      liveLocale: true,
      query: LocaleModel.localeQuery,
      response: { 200: CartModel.cart },
    },
    async ({ body, query }) => await cartService.quote({ ...body, ...query }),
  );

export const cartRouter = new Elysia({ normalize: false, name: "cart" })
  .use(accountCartRouter)
  .use(quoteRouter)
  .use(furinSync(sync));
