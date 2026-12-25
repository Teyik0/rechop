import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { Elysia } from "elysia";

import { t } from "../shared";
import * as PlatformModel from "./model";
import { platformService } from "./service";

export const platformRouter = new Elysia({
  normalize: false,
  name: "platform",
  prefix: "/platform",
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .get(
    "/merchants",
    {
      platform: true,
      detail: { hide: true },
      response: { 200: t.ArrayUnbounded(PlatformModel.merchant) },
    },
    async () => await platformService.merchants(),
  )
  .get(
    "/merchants/:id",
    {
      platform: true,
      detail: { hide: true },
      params: PlatformModel.idParams,
      response: { 200: PlatformModel.merchantSheet },
    },
    async ({ params }) => await platformService.merchant(params.id),
  )
  .post(
    "/merchants/:id/invitations",
    {
      platform: true,
      detail: { hide: true },
      params: PlatformModel.idParams,
      body: PlatformModel.invitationBody,
      response: { 200: PlatformModel.invited },
    },
    async ({ body, params, user }) =>
      await platformService.invite({
        ...body,
        organizationId: params.id,
        adminId: user.id,
      }),
  )
  .delete(
    "/merchants/:id/invitations/:invitationId",
    {
      platform: true,
      detail: { hide: true },
      params: PlatformModel.invitationParams,
      response: { 200: PlatformModel.cancelledInvitation },
    },
    async ({ params, user }) =>
      await platformService.cancelInvitation({
        invitationId: params.invitationId,
        organizationId: params.id,
        adminId: user.id,
      }),
  )
  .patch(
    "/merchants/:id/members/:userId",
    {
      platform: true,
      detail: { hide: true },
      params: PlatformModel.memberParams,
      body: PlatformModel.roleBody,
      response: { 200: PlatformModel.teamChanged },
    },
    async ({ body, params, user }) =>
      await platformService.changeRole({
        ...body,
        organizationId: params.id,
        userId: params.userId,
        adminId: user.id,
      }),
  )
  .delete(
    "/merchants/:id/members/:userId",
    {
      platform: true,
      detail: { hide: true },
      params: PlatformModel.memberParams,
      body: PlatformModel.reasonBody,
      response: { 200: PlatformModel.teamChanged },
    },
    async ({ body, params, user }) =>
      await platformService.removeMember({
        ...body,
        organizationId: params.id,
        userId: params.userId,
        adminId: user.id,
      }),
  )
  .get(
    "/users",
    {
      platform: true,
      detail: { hide: true },
      response: { 200: t.ArrayUnbounded(PlatformModel.user) },
    },
    async () => await platformService.users(),
  )
  .get(
    "/users/:id",
    {
      platform: true,
      detail: { hide: true },
      params: PlatformModel.idParams,
      response: { 200: PlatformModel.userSheet },
    },
    async ({ params }) => await platformService.user(params.id),
  )
  .delete(
    "/users/:id/sessions",
    {
      platform: true,
      detail: { hide: true },
      params: PlatformModel.idParams,
      response: { 200: PlatformModel.changedUser },
    },
    async ({ params, user }) =>
      await platformService.signOut({ userId: params.id, adminId: user.id }),
  )
  .delete(
    "/users/:id/two-factor",
    {
      platform: true,
      detail: { hide: true },
      params: PlatformModel.idParams,
      body: PlatformModel.reasonBody,
      response: { 200: PlatformModel.twoFactorReset },
    },
    async ({ body, params, user }) =>
      await platformService.resetTwoFactor({
        ...body,
        userId: params.id,
        adminId: user.id,
      }),
  )
  .put(
    "/users/:id/block",
    {
      platform: true,
      detail: { hide: true },
      params: PlatformModel.idParams,
      body: PlatformModel.reasonBody,
      response: { 200: PlatformModel.changedUser },
    },
    async ({ body, params, user }) =>
      await platformService.block({
        ...body,
        userId: params.id,
        adminId: user.id,
      }),
  )
  .delete(
    "/users/:id/block",
    {
      platform: true,
      detail: { hide: true },
      params: PlatformModel.idParams,
      response: { 200: PlatformModel.changedUser },
    },
    async ({ params, user }) =>
      await platformService.unblock({ userId: params.id, adminId: user.id }),
  );
