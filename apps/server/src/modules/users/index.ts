import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { Elysia } from "elysia";

import { t } from "../shared";
import * as UserModel from "./model";
import { userService } from "./service";

export const accountRouter = new Elysia({
  normalize: false,
  name: "account",
  prefix: "/account",
  tags: ["Account"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .get(
    "/sessions",
    {
      access: "login",
      response: { 200: t.ArrayUnbounded(UserModel.sessionItem) },
    },
    async ({ set, user }) => {
      set.headers["cache-control"] = "private, no-store";
      return await userService.sessions(user.id);
    },
  )
  .delete(
    "/sessions/:id",
    {
      access: "login",
      params: t.Object({ id: t.String({ minLength: 1 }) }),
      response: { 200: t.Object({ id: t.String() }) },
    },
    async ({ params, set, user }) => {
      set.headers["cache-control"] = "private, no-store";
      return await userService.revokeSession(user.id, params.id);
    },
  )
  .get(
    "/apps",
    {
      access: "login",
      response: { 200: t.ArrayUnbounded(UserModel.appItem) },
    },
    async ({ set, user }) => {
      set.headers["cache-control"] = "private, no-store";
      return await userService.apps(user.id);
    },
  )
  .delete(
    "/apps/:clientId",
    {
      access: "login",
      params: t.Object({ clientId: t.String({ minLength: 1 }) }),
      response: { 200: t.Object({ clientId: t.String() }) },
    },
    async ({ params, user }) =>
      await userService.revokeApp(user.id, params.clientId),
  );
