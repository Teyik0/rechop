import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { Elysia } from "elysia";

import { t } from "../shared";
import * as AddressModel from "./model";
import { addressService } from "./service";

export const addressRouter = new Elysia({
  normalize: false,
  name: "addresses",
  prefix: "/addresses",
  tags: ["Addresses"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .post(
    "/suggestions",
    {
      access: "login",
      body: AddressModel.suggestionsBody,
      response: { 200: t.ArrayUnbounded(AddressModel.suggestion) },
      detail: {
        summary: "Suggest addresses while one is typed",
        description:
          "Up to five addresses of the country, from Google Maps: show that name with them. Empty when nothing matches or Google does not answer, so the address can always be typed by hand. A POST, so what people type stays out of the URLs that traces keep.",
      },
    },
    async ({ body, set, user }) => {
      set.headers["cache-control"] = "private, no-store";
      return await addressService.suggest({ ...body, userId: user.id });
    },
  )
  .post(
    "/read",
    {
      access: "login",
      body: AddressModel.readBody,
      response: { 200: AddressModel.address },
      detail: { summary: "Read the full address of a suggestion" },
    },
    async ({ body, set, user }) => {
      set.headers["cache-control"] = "private, no-store";
      return await addressService.read({ ...body, userId: user.id });
    },
  );
