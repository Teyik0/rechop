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
  .post(
    "/",
    {
      access: "login",
      body: OrganizationModel.openBody,
      response: { 201: OrganizationModel.opened },
      detail: {
        description:
          "Open a merchant account: an organization owned by the caller, its language, a main stock and its first store, with no address to sell from. One team per account.",
      },
    },
    async ({ body, request, user }) =>
      await organizationService.open({ ...body, request, user }),
  )
  .patch(
    "/",
    {
      member: "session",
      body: OrganizationModel.renameBody,
      response: { 200: OrganizationModel.renameBody },
      detail: {
        description:
          "Owners only. Rename the organization, the team behind the stores: its stores keep their own names.",
      },
    },
    async ({ body, organizationId, role }) =>
      await organizationService.rename({ organizationId, role }, body),
  )
  .get(
    "/handles/:handle",
    {
      access: "login",
      params: OrganizationModel.handleParams,
      response: {
        200: t.ObjectClosed({
          handle: OrganizationModel.handleParams.properties.handle,
        }),
      },
      detail: {
        description:
          "Check that a store handle is free: 409 when a store has it, 422 when the platform reserves it.",
      },
    },
    async ({ params }) => await organizationService.handle(params.handle),
  )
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
