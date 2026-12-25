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
