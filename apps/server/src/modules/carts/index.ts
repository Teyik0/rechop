import { EDGE_COUNTRY_HEADER } from "@rechop/server/client";
import { env } from "@rechop/server/lib/env";
import {
  agentCalls,
  SHOP_AGENT,
  shopperIp,
} from "@rechop/server/lib/shopper-ip";
import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { Elysia } from "elysia";

import { SessionRequired } from "../customer-accounts/errors";
import { mcpPlugin } from "../mcp/tools";
import { BuyerRequired } from "../orders/errors";
import * as OrderModel from "../orders/model";
import { orderService } from "../orders/service";
import { originRefusal, storePlugin } from "../stores/plugin";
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
      shopper: true,
      storeLocale: true,
      query: CartModel.cartQuery,
      response: { 200: CartModel.cart },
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
      shopper: true,
      body: CartModel.patchBody,
      storeLocale: true,
      query: CartModel.cartQuery,
      response: { 200: CartModel.cart },
    },
    async ({ body, query, shop, user, request, server }) =>
      await cartService.patch({
        ...body,
        ...query,
        near: request.headers.get(EDGE_COUNTRY_HEADER),
        organizationId: shop.organizationId,
        storeId: shop.id,
        userId: user.id,
        addedBy: null,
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
      shopper: true,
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
      body: CartModel.quoteBody,
      storeLocale: true,
      anySite: true,
      customerIfAny: true,
      query: CartModel.cartQuery,
      response: { 200: CartModel.cart },
      mcp: {
        name: "quote_cart",
        audience: ["shop"],
        readOnly: true,
        description:
          "Price the cart you keep for the customer, without saving anything: items (variantId, quantity and, for a pack with choices, selections), discountCode only when the customer gave you one, and replaces, the order.id of their earlier unpaid order, whose stock and code then count as free. Returns the lines with their issue (UNAVAILABLE, INSUFFICIENT_STOCK with the quantity still available, CHOICE_INCOMPLETE or CHOICE_UNAVAILABLE: choose it again), the promotions, the discount code and why it does not apply, shipping (the country the cart is priced for and its rate, maxDays the longest delivery; pass country, an ISO code such as FR, for another one), pickupLocations (where the customer can collect the order for free and the times when they can come; pass delivery PICKUP and its id as locationId to price it so), the totals in the smallest unit of the currency, and blockedBy, the reason checkout_cart would refuse (null when ready). Price it again after every change and right before checkout_cart. Trying many codes is refused for a minute (DISCOUNT_ATTEMPTS_EXCEEDED).",
        publicDescription:
          "Price a cart kept by the site, without saving anything: its lines with their issue, promotions, shipping, pickup places and total. With the token of a signed-in customer, it is priced as their order will be: what they alone are offered, and their own unpaid order counted as free (replaces is then ignored). discountCode applies a code the customer typed: discount.problem says why it does not apply, and trying many codes is refused for a minute (DISCOUNT_ATTEMPTS_EXCEEDED). Read it again before each payment: a price or a stock read from the catalog can be a minute old. blockedBy says why the order would be refused, null when it would not.",
      },
    },
    async ({ body, customer, query, request, server, shop, staleToken }) =>
      staleToken
        ? new SessionRequired()
        : await cartService.quote({
            ...body,
            ...query,
            customerId: customer?.id,
            near: request.headers.get(EDGE_COUNTRY_HEADER),
            organizationId: shop.organizationId,
            storeId: shop.id,
            ip: shopperIp(
              request,
              server,
              env.PROXY_SECRET,
              env.BEHIND_EDGE === "1",
            ),
          }),
  );

const checkoutRouter = new Elysia({
  normalize: false,
  name: "checkout",
  prefix: "/stores/:storeId/checkout",
  tags: ["Cart"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(storePlugin)
  .use(mcpPlugin)
  .post(
    "/",
    {
      access: "guest",
      storeLocale: true,
      anySite: true,
      customerIfAny: true,
      body: OrderModel.checkoutBody,
      response: { 201: OrderModel.checkoutResult },
      mcp: {
        name: "checkout_cart",
        audience: ["shop"],
        hidden: ["items", "discountCode"],
        required: ["guest"],
        pages: {
          returnUrl: "checkout/success",
          cancelUrl: "cart",
          withdrawalUrl: "withdrawal",
        },
        publicDescription:
          "Order for a customer and return checkoutUrl, the Stripe page where they pay: send them there. Without an account, send guest. With the token of a signed-in customer, send items and discountCode at the root instead: the order takes the name and the email of the account (ACCOUNT_NAME_REQUIRED while it has no name, SESSION_REQUIRED once the session ended), and replaces their earlier unpaid order by itself. Call it from the customer's browser, never from your server: orders are limited by network, so all the customers of a server would share one limit. Send guest, delivery, the three pages of the site, termsId (terms.id of /legal, once the customer accepted those terms) and expected, what they saw. To collect, delivery takes at, one of the times of the place in the cart. The stock is held until order.expiresAt. Keep order.id: if the customer comes back without paying, send it as guest.replaces in the next order, and as replaces when pricing the cart. Nothing is recorded about an abandoned order's customer. The refusals to show: RETURN_URL_NOT_ALLOWED (prove the site first), PRICE_CHANGED (price the cart again), PICKUP_TIME_GONE (let them pick one of its times: none means the place is closed for now), TERMS_CHANGED, ADDRESS_NOT_FOUND, ADDRESS_UNCONFIRMED, CHECKOUT_IN_PROGRESS (the earlier order is being paid, or could not be closed yet: send the same request again in a moment), ORDER_NOT_REPLACEABLE (the earlier order was paid: forget its id and tell the customer), CHECKOUT_LIMIT_REACHED (20 orders an hour from one network without an account, or with one account).",
        description:
          "Order for the customer and return checkoutUrl, the Stripe page where they pay: give them that link with the total, you never pay and never ask for a card. Send guest: their email (the order and its emails go there) and name, the items you priced with quote_cart and the discountCode the customer gave you, and replaces, the order.id of their earlier unpaid order once they change their mind, which this one then replaces. Send delivery { method: HOME, address } to ship it, or { method: PICKUP, locationId, at } (a place of pickupLocations of the quote, and one of its times, chosen by the customer) for them to collect it for free; termsId, terms.id of get_legal, only once they said they accept those terms; and expected, the total, currency and shipping.maxDays of the last quote. The stock is held until order.expiresAt. Refusals: PRICE_CHANGED (quote again and show the new total), TERMS_CHANGED (show the new terms and ask again), PICKUP_TIME_GONE (let them pick one of the times it returns), PICKUP_NOT_OFFERED, ADDRESS_NOT_FOUND, ADDRESS_UNCONFIRMED (read the address back and send addressConfirmed once they confirm it), CHECKOUT_IN_PROGRESS (the earlier order is being paid: send the same request again in a moment), ORDER_NOT_REPLACEABLE (the earlier order was paid: drop replaces and tell them), PAYMENTS_NOT_READY or STORE_NOT_READY (the store cannot take orders yet), CHECKOUT_LIMIT_REACHED (too many orders from agents on this network this hour: try again later, or order on the shop's site).",
      },
    },
    async ({
      body: { guest, items, discountCode, ...body },
      customer,
      query,
      request,
      server,
      shop,
      staleToken,
      user,
    }) => {
      const order = {
        ...body,
        ...query,
        organizationId: shop.organizationId,
        storeId: shop.id,
        origin: request.headers.get("origin"),
        ip: shopperIp(
          request,
          server,
          env.PROXY_SECRET,
          env.BEHIND_EDGE === "1",
        ),
      };
      if (guest) {
        return await cartService.checkoutGuest({
          ...order,
          guest,
          placedBy: agentCalls.has(request) ? SHOP_AGENT : null,
        });
      }
      if (customer) {
        return await cartService.checkoutCustomer({
          ...order,
          customer,
          items,
          discountCode,
        });
      }
      if (staleToken || items) {
        return new SessionRequired();
      }
      if (!user) {
        return new BuyerRequired();
      }
      return (
        (await originRefusal(request, shop.id)) ??
        (await cartService.checkout({
          ...order,
          userId: user.id,
          placedBy: null,
        }))
      );
    },
  )
  .post(
    "/return",
    {
      liveStore: true,
      anySite: true,
      body: OrderModel.returnBody,
      response: { 200: OrderModel.returnResult },
      detail: {
        operationId: "settle_return",
        description:
          "Where a customer back from Stripe stands: reads the session on Stripe when its order is still PENDING and marks it paid, without waiting for the webhook. Knowing the session is enough, so a customer whose agent ordered needs no login.",
      },
    },
    async ({ body, shop }) =>
      await orderService.settleReturn({
        ...body,
        organizationId: shop.organizationId,
        storeId: shop.id,
      }),
  );

export const cartRouter = new Elysia({ normalize: false, name: "cart" })
  .use(storeCartRouter)
  .use(checkoutRouter);
