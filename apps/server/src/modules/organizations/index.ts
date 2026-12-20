import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { Elysia } from "elysia";

import { t } from "../shared";
import * as OrganizationModel from "./model";
import { organizationService } from "./service";

const idParams = t.Object({ id: t.String({ minLength: 1 }) });

export const organizationRouter = new Elysia({
  normalize: false,
  name: "organization",
  prefix: "/organization",
  tags: ["Organization"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .get(
    "/team",
    {
      member: "session",
      response: { 200: OrganizationModel.team },
    },
    async ({ organizationId, role, user }) =>
      await organizationService.team({ organizationId, role, userId: user.id }),
  )
  .get(
    "/invitations/:id",
    {
      params: idParams,
      query: OrganizationModel.invitationQuery,
      response: { 200: OrganizationModel.invitation },
    },
    async ({ params, query }) =>
      await organizationService.invitation(params.id, query.proof),
  )
  .post(
    "/api-keys",
    {
      member: "session",
      body: OrganizationModel.createApiKeyBody,
      response: { 200: OrganizationModel.createdApiKey },
    },
    async ({ body, organizationId, role, user }) =>
      await organizationService.createApiKey(
        { organizationId, role, userId: user.id },
        body,
      ),
  )
  .post(
    "/api-keys/:id/roll",
    {
      member: "session",
      params: idParams,
      response: { 200: t.Object({ id: t.String(), key: t.String() }) },
    },
    async ({ organizationId, params, role }) =>
      await organizationService.rollApiKey({ organizationId, role }, params.id),
  )
  .delete(
    "/api-keys/:id",
    {
      member: "session",
      params: idParams,
      response: { 200: t.Object({ id: t.String() }) },
    },
    async ({ organizationId, params, role }) =>
      await organizationService.deleteApiKey(
        { organizationId, role },
        params.id,
      ),
  );
