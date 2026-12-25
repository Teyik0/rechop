import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import { storePlugin } from "../stores/plugin";
import * as SellerModel from "./model";
import { sellerService } from "./service";

export const sellerRouter = new Elysia({
  normalize: false,
  name: "seller",
  tags: ["Legal"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(storePlugin)
  .use(mcpPlugin)
  .get(
    "/seller",
    {
      member: true,
      response: { 200: SellerModel.seller },
      mcp: {
        name: "get_seller",
        description:
          "The business behind the merchant's stores, as their legal notice shows it: name, legal form, SIREN, address, contact, mediator, and whether it charges VAT. It is the same for every store of the merchant. 404 until an owner fills it in on Settings > Legal in the dashboard, and vatExempt false while Rechop does not compute VAT: in both cases every store refuses checkout (STORE_NOT_READY).",
      },
    },
    async ({ organizationId }) => await sellerService.get(organizationId),
  )
  .put(
    "/seller",
    {
      member: "session",
      headers: SellerModel.putHeaders,
      body: SellerModel.putBody,
      response: { 200: SellerModel.seller },
      detail: {
        description:
          "Owners only. Replaces the whole legal identity of the business: this adds a version, and the orders already placed keep the one that sold them. Saving the same identity changes nothing.",
      },
    },
    async ({ body, headers, organizationId, role }) =>
      await sellerService.put(
        { organizationId, role },
        body,
        headers["x-version"],
      ),
  )
  .get(
    "/stores/:storeId/legal",
    {
      storeLocale: true,
      anySite: true,
      response: { 200: SellerModel.legal },
      mcp: {
        name: "get_legal",
        audience: ["shop"],
        description:
          "Who sells in this shop (the business, its address, its contact and the mediator a customer can turn to), its terms of sale and its privacy policy, in one of the shop's languages. Read it before checkout_cart: give the customer the terms, and send terms.id as termsId only once they said they accept them.",
      },
    },
    async ({ query: { locale }, shop }) =>
      await sellerService.legal(shop.organizationId, locale),
  );
