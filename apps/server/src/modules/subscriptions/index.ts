import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import * as PaymentModel from "../payments/model";
import * as SubscriptionModel from "./model";
import { subscriptionService } from "./service";

export const subscriptionRouter = new Elysia({
  normalize: false,
  name: "subscription",
  tags: ["Subscription"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(mcpPlugin)
  .get(
    "/subscription",
    {
      member: true,
      query: SubscriptionModel.getQuery,
      response: { 200: SubscriptionModel.subscription },
      mcp: {
        name: "get_subscription",
        description:
          "The plan the merchant pays Rechop, which sets what Rechop takes on each paid order, and how many stores, products and assistant messages it includes: usage gives what is used and the limit of each. Read it before creating several stores or products. Only an owner changes it, on Settings > Organization in the dashboard: you never pay, change or cancel it.",
      },
    },
    async ({ organizationId, query }) =>
      await subscriptionService.get(organizationId, query),
  )
  .post(
    "/subscription/link",
    {
      member: "session",
      body: SubscriptionModel.linkBody,
      response: { 200: PaymentModel.link },
      detail: {
        description:
          "Owners only. Returns a Stripe page: on FREE, the one that pays the plan given; on a paid plan, the one to change it, cancel it, change the card and find the invoices, which a merchant back on FREE opens without a plan.",
      },
    },
    async ({ body, organizationId, role }) =>
      await subscriptionService.link({ organizationId, role }, body),
  )
  .post(
    "/stripe/subscriptions",
    { parse: "none", detail: { hide: true } },
    async ({ request, status }) =>
      (await subscriptionService.receive(
        await request.text(),
        request.headers.get("stripe-signature"),
      ))
        ? { received: true }
        : status("Bad Request", { received: false }),
  );
