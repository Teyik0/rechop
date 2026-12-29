import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { Elysia } from "elysia";

import { t } from "../shared";
import * as AccountModel from "./model";
import { accountService } from "./service";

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
      response: { 200: t.ArrayUnbounded(AccountModel.sessionItem) },
    },
    async ({ set, user }) => {
      set.headers["cache-control"] = "private, no-store";
      return await accountService.sessions(user.id);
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
      return await accountService.revokeSession(user.id, params.id);
    },
  )
  .get(
    "/export",
    {
      access: "login",
      response: { 200: AccountModel.exported },
      detail: {
        description:
          "Everything held on the signed-in account of the dashboard, as a JSON file. What a merchant holds on one of its customers is exported from the store (GET /stores/:storeId/account/export).",
      },
    },
    async ({ set, user }) => {
      set.headers["cache-control"] = "private, no-store";
      set.headers["content-disposition"] =
        'attachment; filename="account-data.json"';
      return await accountService.export(user.id);
    },
  )
  .get(
    "/apps",
    {
      access: "login",
      response: { 200: t.ArrayUnbounded(AccountModel.appItem) },
    },
    async ({ set, user }) => {
      set.headers["cache-control"] = "private, no-store";
      return await accountService.apps(user.id);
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
      await accountService.revokeApp(user.id, params.clientId),
  );
