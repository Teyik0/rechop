import { env } from "@rechop/server/lib/env";
import { shopperIp } from "@rechop/server/lib/shopper-ip";
import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import { storePlugin } from "../stores/plugin";
import * as CarrierModel from "./model";
import { carrierService } from "./service";

const accountRouter = new Elysia({
  normalize: false,
  name: "carrier-account",
  tags: ["Carriers"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(furinInvalidate())
  .use(mcpPlugin)
  .get(
    "/carrier-account",
    {
      member: true,
      response: { 200: CarrierModel.carrierAccount },
      mcp: {
        name: "get_carrier_account",
        description:
          "Whether the merchant's Boxtal account is connected, which every store needs to deliver to Mondial Relay and Chronopost relay points, next to a relayAmount on its shipping rate to France (update_store). 404 before an owner connects it on Settings > Shipping in the dashboard, where only a person types the two keys: never ask for them, and refuse them here.",
      },
    },
    async ({ organizationId }) => await carrierService.get(organizationId),
  )
  .put(
    "/carrier-account",
    {
      member: "session",
      body: CarrierModel.putBody,
      response: { 200: CarrierModel.carrierAccount },
      detail: {
        description:
          "Owners only. Connects the merchant's Boxtal account, or replaces its keys, once Boxtal accepted them. No answer ever holds the keys.",
      },
    },
    async ({ body, invalidate, organizationId, role }) => {
      invalidate("/carrier-account");
      return await carrierService.connect({ organizationId, role }, body);
    },
  )
  .delete(
    "/carrier-account",
    {
      member: "session",
      detail: {
        description:
          "Owners only. Deletes the keys: the stores keep their relay price, and customers no longer see the choice.",
      },
    },
    async ({ invalidate, organizationId, role, status }) => {
      invalidate("/carrier-account");
      const refused = await carrierService.disconnect({ organizationId, role });
      return refused ?? status(200);
    },
  );

const relayRouter = new Elysia({
  normalize: false,
  name: "relay-points",
  tags: ["Carriers"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(storePlugin)
  .use(mcpPlugin)
  .post(
    "/stores/:storeId/relay-points",
    {
      access: "guest",
      liveStore: true,
      anySite: true,
      body: CarrierModel.relayBody,
      response: { 200: CarrierModel.relayPoints },
      mcp: {
        name: "find_relay_points",
        audience: ["shop"],
        readOnly: true,
        publicDescription:
          "The Mondial Relay and Chronopost points near a place in France, the nearest first, when relay is set on the quote. Send the point the customer picks to checkout as delivery { method: RELAY, point: { network, code, near }, recipient }, near being this same search. RELAY_NOT_OFFERED: the store no longer offers it. RELAY_UNAVAILABLE: offer another delivery, or try again. Call it from the customer's browser, never from your server: searches are limited by network (RELAY_LIMIT_REACHED).",
        description:
          'Find the Mondial Relay and Chronopost points near a place in France, the nearest first, when relay is set on the cart. Ask the user for a postal code, and send street and city with it when they gave an address, for better distances. Show a few with their name, address, distance and hours, let the user choose, then send its network and code to checkout_cart with this same near. A network never changes the price. Example: { near: { postalCode: "69002", city: "Lyon", street: "12 rue Mercière" } }.',
      },
    },
    async ({ body, request, server, shop, user }) =>
      await carrierService.search({
        ...body,
        organizationId: shop.organizationId,
        storeId: shop.id,
        ip: shopperIp(
          request,
          server,
          env.PROXY_SECRET,
          env.BEHIND_EDGE === "1",
        ),
        userId: user?.id,
      }),
  );

export const carrierRouter = new Elysia({ normalize: false, name: "carriers" })
  .use(accountRouter)
  .use(relayRouter);
