import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import { uuidGuard } from "../shared";
import * as LegalTextModel from "./model";
import { legalTextService } from "./service";

export const legalTextsRouter = new Elysia({
  normalize: false,
  name: "legal-texts",
  prefix: "/legal-texts",
  tags: ["Legal"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(mcpPlugin)
  .get(
    "/",
    {
      member: true,
      response: { 200: LegalTextModel.listResult },
      mcp: {
        name: "list_legal_texts",
        description:
          "The terms of sale (TERMS) and the privacy policy (PRIVACY) in force in each language, the same for every store of the merchant, without their text (get_legal_text), and the ones missing: a store refuses checkout in a language it serves while one is missing (STORE_NOT_READY). An owner writes and publishes them on Settings > Legal in the dashboard, from a draft Rechop fills in, which no lawyer has reviewed: no tool publishes them.",
      },
    },
    async ({ organizationId }) => await legalTextService.list(organizationId),
  )
  .get(
    "/:id",
    {
      member: true,
      params: uuidGuard,
      response: { 200: LegalTextModel.legalTextResult },
      mcp: {
        name: "get_legal_text",
        description:
          "One published version of the terms or the privacy policy, in force or replaced: an id from list_legal_texts, or the termsId of an order for the terms its customer accepted.",
      },
    },
    async ({ organizationId, params: { id } }) =>
      await legalTextService.get(organizationId, id),
  )
  .post(
    "/",
    {
      member: "session",
      headers: LegalTextModel.publishHeaders,
      body: LegalTextModel.publishBody,
      response: { 200: LegalTextModel.legalTextResult },
      detail: {
        description:
          "Owners only. Publishes a new version of the terms or the privacy policy in one language, which applies at once to every store. A published version never changes: orders keep the one their customer accepted. The same text again publishes nothing.",
      },
    },
    async ({ body, headers, organizationId, role }) =>
      await legalTextService.publish(
        { organizationId, role },
        body,
        headers["x-version"],
      ),
  );
