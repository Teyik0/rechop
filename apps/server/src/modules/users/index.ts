import { betterAuthPlugin } from "@spice-world/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@spice-world/server/plugins/drizzle.plugin";
import { Elysia, t } from "elysia";

import * as UserModel from "./model";
import { userService } from "./service";

export const userRouter = new Elysia({
  name: "users",
  prefix: "/users",
  tags: ["Users"],
})
  .use(drizzleErrorPlugin)
  .use(betterAuthPlugin)
  .get(
    "/",
    {
      access: "admin",
      query: UserModel.getQuery,
      response: { 200: t.Array(UserModel.userListItem) },
    },
    async ({ query }) => await userService.get(query),
  )
  .get(
    "/facets",
    {
      access: "admin",
      query: UserModel.facetsQuery,
      response: { 200: UserModel.facets },
    },
    async ({ query }) => await userService.facets(query),
  )
  .get(
    "/:id",
    {
      access: "admin",
      params: t.Object({ id: t.String({ minLength: 1 }) }),
      response: { 200: UserModel.userResult },
    },
    async ({ params }) => await userService.getById(params),
  );

export const accountRouter = new Elysia({
  name: "account",
  prefix: "/account",
  tags: ["Account"],
})
  .use(drizzleErrorPlugin)
  .use(betterAuthPlugin)
  .get(
    "/sessions",
    {
      access: "login",
      response: { 200: t.Array(UserModel.sessionItem) },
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
  );
