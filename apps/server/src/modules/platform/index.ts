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
  detail: { hide: true },
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .get(
    "/merchants",
    {
      platform: true,
      response: { 200: t.ArrayUnbounded(PlatformModel.merchant) },
    },
    async () => await platformService.merchants(),
  )
  .get(
    "/merchants/:id",
    {
      platform: true,
      params: PlatformModel.idParams,
      response: { 200: PlatformModel.merchantSheet },
    },
    async ({ params }) => await platformService.merchant(params.id),
  );
