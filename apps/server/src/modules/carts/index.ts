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
      mcp: {
        name: "get_cart",
        audience: ["shop"],
        description:
          "Return the user's cart priced now: lines with their id, the choices of a pack with choices (selections, each surcharge included in unitPrice) and their issue (UNAVAILABLE, INSUFFICIENT_STOCK, CHOICE_INCOMPLETE when the pack changed and the line must be chosen again, CHOICE_UNAVAILABLE when a chosen item is no longer for sale or out of stock) and, on INSUFFICIENT_STOCK, the quantity still available, the discount code, why it does not apply and the amount of eligible items still missing (0: add any eligible item), totals, all in the smallest unit of the cart's currency, shipping (the country the cart is priced for and its rate; pass country, an ISO code such as FR, for another one), pickupLocations (where the user can collect the order for free instead, and the times when they can come; pass delivery PICKUP and its id as locationId to price it so, then pickup is that place) and blockedBy, the reason checkout would refuse (null when ready).",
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
      shopper: true,
      body: CartModel.patchBody,
      storeLocale: true,
      query: CartModel.cartQuery,
      response: { 200: CartModel.cart },
      mcp: {
        name: "update_cart",
        audience: ["shop"],
        description:
          "Change the user's cart in one call. items.add adds units: an item with the same variant and the same choices as a line raises its quantity, any other becomes a new line. For a pack with choices (get_product shows choice: true), send selections: for every slot with several options or a collection, the optionIds picked with their quantities summing to the slot quantity, and for a collection option the picked variantId. items.set gives the total quantity wanted for a line, by its id from get_cart (not an increment); items.remove drops lines by id; discountCode applies a code the user gave you, null removes it. All or nothing: the whole call is refused when a line it adds or raises is not for sale or short of stock, or when it would take the stock another line holds (lines get stock in cart order); INSUFFICIENT_STOCK then gives in available the quantity that line can reach. A line already short does not block changes to the others, and lowering it is accepted. Every wrong line id or choice is listed in details.problems. Unknown, used up or already used codes are refused; a code that does not fit the lines yet is kept with its problem. Code attempts are rate limited: never guess codes.",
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
      detail: {
        operationId: "quote_cart",
        description:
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
        hidden: ["guest", "items", "discountCode"],
        pages: {
          returnUrl: "checkout/success",
          cancelUrl: "cart",
          withdrawalUrl: "withdrawal",
        },
        publicDescription:
          "Order for a customer and return checkoutUrl, the Stripe page where they pay: send them there. Without an account, send guest. With the token of a signed-in customer, send items and discountCode at the root instead: the order takes the name and the email of the account (ACCOUNT_NAME_REQUIRED while it has no name, SESSION_REQUIRED once the session ended), and replaces their earlier unpaid order by itself. Call it from the customer's browser, never from your server: orders are limited by network, so all the customers of a server would share one limit. Send guest, delivery, the three pages of the site, termsId (terms.id of /legal, once the customer accepted those terms) and expected, what they saw. To collect, delivery takes at, one of the times of the place in the cart. The stock is held until order.expiresAt. Keep order.id: if the customer comes back without paying, send it as guest.replaces in the next order, and as replaces when pricing the cart. Nothing is recorded about an abandoned order's customer. The refusals to show: RETURN_URL_NOT_ALLOWED (prove the site first), PRICE_CHANGED (price the cart again), PICKUP_TIME_GONE (let them pick one of its times: none means the place is closed for now), TERMS_CHANGED, ADDRESS_NOT_FOUND, ADDRESS_UNCONFIRMED, CHECKOUT_IN_PROGRESS (the earlier order is being paid, or could not be closed yet: send the same request again in a moment), ORDER_NOT_REPLACEABLE (the earlier order was paid: forget its id and tell the customer), CHECKOUT_LIMIT_REACHED (20 orders an hour from one network without an account, or with one account).",
        description:
          "First give the user the terms of sale of the store (get_legal, in the same locale), and once they said they accept them, send terms.id as termsId. TERMS_CHANGED: read them again, the merchant has just published others. Order the user's cart and return checkoutUrl, the Stripe page where they pay: give them that link, you never pay. The stock is held until order.expiresAt; a new call cancels the earlier unpaid order of this store and closes its link, so only the latest link works. CHECKOUT_IN_PROGRESS: the earlier link was just paid, and that order is now paid (list their orders), or another checkout runs at the same time: ask them to finish it. PAYMENTS_NOT_READY or STORE_NOT_READY: the store cannot take orders yet, nothing to retry. CHECKOUT_LIMIT_REACHED: this account started 20 orders in an hour, tell the user to try again later. Send delivery { method: HOME, address } to ship the order, or { method: PICKUP, locationId, at } (an id from pickupLocations of get_cart, and one of its times, chosen by the user) for the user to collect it for free: they get an email once it is ready. PICKUP_NOT_OFFERED: that place no longer offers it, read the cart again. PICKUP_TIME_GONE: that time is no longer possible, ask the user to pick one of the times it returns. Without delivery, the order ships to the address of their last delivery in this store: read order.delivery.address back to them with the total and the longest delivery time (order.maxDays, in days), or when it is ready to collect (order.pickupAt, in the time zone of order.delivery): an order paid too late for that time gets the next one possible, which the confirmation email gives. SHIPPING_ADDRESS_REQUIRED: nothing was ever shipped to them, ask for the address or where to collect. ADDRESS_UNCONFIRMED: read the address back, and send addressConfirmed only once they confirm it.",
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
        return await cartService.checkoutGuest({ ...order, guest });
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
          placedBy: delegatedUsers.get(request)?.agent.id ?? null,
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
