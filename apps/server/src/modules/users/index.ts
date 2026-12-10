import { sync } from "@spice-world/server/lib/sync";
import { betterAuthPlugin } from "@spice-world/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@spice-world/server/plugins/drizzle.plugin";
import { furinSync } from "@teyik0/furin/sync";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import { t, TAKE_MAX } from "../shared";
import * as UserModel from "./model";
import { userService } from "./service";

export const userRouter = new Elysia({
  normalize: false,
  name: "users",
  prefix: "/users",
  tags: ["Users"],
})
  .use(drizzleErrorPlugin)
  .use(betterAuthPlugin)
  .use(furinSync(sync))
  .use(mcpPlugin)
  .get(
    "/",
    {
      access: "admin",
      query: UserModel.getQuery,
      response: {
        200: t.Array(UserModel.userListItem, { maxItems: TAKE_MAX }),
      },
      mcp: {
        name: "list_users",
        description:
          "List customers and admins. Search by name or email, filter by role, ban or orders, sort by spend or activity.",
      },
    },
    async ({ query }) => await userService.get(query),
  )
  .get(
    "/facets",
    {
      access: "admin",
      query: UserModel.facetsQuery,
      response: { 200: UserModel.facets },
      mcp: {
        name: "user_facets",
        description: "Count users by role, ban and orders for the filters.",
      },
    },
    async ({ query }) => await userService.facets(query),
  )
  .get(
    "/:id",
    {
      access: "admin",
      params: t.Object({ id: t.String({ minLength: 1 }) }),
      response: { 200: UserModel.userResult },
      mcp: {
        name: "get_user",
        description:
          "Return one user with their activity. Use an id from list_users.",
      },
    },
    async ({ params }) => await userService.getById(params),
  );

export const accountRouter = new Elysia({
  normalize: false,
  name: "account",
  prefix: "/account",
  tags: ["Account"],
})
  .use(drizzleErrorPlugin)
  .use(betterAuthPlugin)
  .use(furinSync(sync))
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
    async ({ params, set, user, invalidate, mutation }) => {
      set.headers["cache-control"] = "private, no-store";
      invalidate("/account/sessions");
      return await userService.revokeSession(mutation, user.id, params.id);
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
    async ({ params, user, invalidate, mutation }) => {
      invalidate("/account/apps");
      return await userService.revokeApp(mutation, user.id, params.clientId);
    },
  )
  .post(
    "/api-keys",
    {
      access: "login",
      idempotent: false,
      body: UserModel.apiKeyCreate,
      response: { 200: UserModel.createdApiKey },
    },
    async ({ body, user }) => await userService.createApiKey(user.id, body),
  )
  .post(
    "/api-keys/:id/roll",
    {
      access: "login",
      idempotent: false,
      params: t.Object({ id: t.String({ minLength: 1 }) }),
      response: { 200: t.Object({ id: t.String(), key: t.String() }) },
    },
    async ({ params, user }) =>
      await userService.rollApiKey(user.id, params.id),
  );
