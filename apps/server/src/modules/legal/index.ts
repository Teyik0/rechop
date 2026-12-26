import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import { uuidGuard } from "../shared";
import { storePlugin } from "../stores/plugin";
import * as LegalModel from "./model";
import { legalService } from "./service";

export const legalRouter = new Elysia({
  normalize: false,
  name: "legal",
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
      response: { 200: LegalModel.seller },
      mcp: {
        name: "get_seller",
        description:
          "The business behind the merchant's stores, as their legal notice shows it: name, legal form, SIREN, address, contact, mediator, and whether it charges VAT. It is the same for every store of the merchant. 404 until an owner fills it in on Settings > Legal in the dashboard: until then every store refuses checkout (STORE_NOT_READY), the SELLER step of get_launch_status.",
      },
    },
    async ({ organizationId }) => await legalService.getSeller(organizationId),
  )
  .put(
    "/seller",
    {
      member: "session",
      headers: LegalModel.sellerHeaders,
      body: LegalModel.sellerBody,
      response: { 200: LegalModel.seller },
      detail: {
        description:
          "Owners only. Replaces the whole legal identity of the business: this adds a version, and the orders already placed keep the one that sold them. Saving the same identity changes nothing.",
      },
    },
    async ({ body, headers, organizationId, role }) =>
      await legalService.putSeller(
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
      response: { 200: LegalModel.legal },
      mcp: {
        name: "get_legal",
        audience: ["shop"],
        description:
          "Who sells in this shop (the business, its address, its contact and the mediator a customer can turn to), its terms of sale and its privacy policy, in one of the shop's languages. Read it before checkout_cart: give the customer the terms, and send terms.id as termsId only once they said they accept them.",
      },
    },
    async ({ query: { locale }, shop }) =>
      await legalService.ofStore(shop.organizationId, locale),
  )
  .get(
    "/legal-texts",
    {
      member: true,
      response: { 200: LegalModel.listResult },
      mcp: {
        name: "list_legal_texts",
        description:
          "The terms of sale (TERMS) and the privacy policy (PRIVACY) in force in each language, the same for every store of the merchant, without their text (get_legal_text), and the ones missing: a store refuses checkout in a language it serves while one is missing (STORE_NOT_READY), the TEXTS step of get_launch_status. An owner writes and publishes them on Settings > Legal in the dashboard, from a draft Rechop fills in, which no lawyer has reviewed: no tool publishes them.",
      },
    },
    async ({ organizationId }) => await legalService.listTexts(organizationId),
  )
  .get(
    "/legal-texts/:id",
    {
      member: true,
      params: uuidGuard,
      response: { 200: LegalModel.legalTextResult },
      mcp: {
        name: "get_legal_text",
        description:
          "One published version of the terms or the privacy policy, in force or replaced: an id from list_legal_texts, or the termsId of an order for the terms its customer accepted.",
      },
    },
    async ({ organizationId, params: { id } }) =>
      await legalService.getText(organizationId, id),
  )
  .post(
    "/legal-texts",
    {
      member: "session",
      headers: LegalModel.publishHeaders,
      body: LegalModel.publishBody,
      response: { 200: LegalModel.legalTextResult },
      detail: {
        description:
          "Owners only. Publishes a new version of the terms or the privacy policy in one language, which applies at once to every store. A published version never changes: orders keep the one their customer accepted. The same text again publishes nothing.",
      },
    },
    async ({ body, headers, organizationId, role }) =>
      await legalService.publishText(
        { organizationId, role },
        body,
        headers["x-version"],
      ),
  );
