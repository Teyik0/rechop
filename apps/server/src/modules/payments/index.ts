import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import * as PaymentModel from "./model";
import { paymentService } from "./service";

export const paymentRouter = new Elysia({
  normalize: false,
  name: "payment",
  tags: ["Payments"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(mcpPlugin)
  .get(
    "/payment-account",
    {
      member: true,
      query: PaymentModel.getQuery,
      response: { 200: PaymentModel.account },
      mcp: {
        name: "get_payment_account",
        description:
          "The merchant's Stripe account: every store of the merchant takes card payments on it once ACTIVE, and refuses checkout (PAYMENTS_NOT_READY) until then, the PAYMENTS step of get_launch_status. 404 before an owner opens it on Settings > Organization in the dashboard, where only a person can give Stripe what it asks.",
      },
    },
    async ({ organizationId, query }) =>
      await paymentService.get(organizationId, query),
  )
  .post(
    "/payment-account/link",
    {
      member: "session",
      body: PaymentModel.linkBody,
      response: { 200: PaymentModel.link },
      detail: {
        description:
          "Owners only. Opens the merchant's Stripe account the first time, or another one when it is REJECTED or DISCONNECTED, in the country given, then returns a Stripe page: onboarding until the account is active, its Stripe Dashboard after.",
      },
    },
    async ({ body, organizationId, role }) =>
      await paymentService.link({ organizationId, role }, body),
  )
  .post(
    "/stripe/webhook",
    { parse: "none", detail: { hide: true } },
    async ({ request, status }) =>
      (await paymentService.receive(
        await request.text(),
        request.headers.get("stripe-signature"),
      ))
        ? { received: true }
        : status("Bad Request", { received: false }),
  );
