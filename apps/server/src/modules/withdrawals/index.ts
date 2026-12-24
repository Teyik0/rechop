import { env } from "@rechop/server/lib/env";
import { shopperIp } from "@rechop/server/lib/shopper-ip";
import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import { t, TAKE_MAX, uuidGuard } from "../shared";
import { storePlugin } from "../stores/plugin";
import * as WithdrawalModel from "./model";
import { withdrawalService } from "./service";

export const withdrawalRouter = new Elysia({
  normalize: false,
  name: "withdrawals",
  tags: ["Withdrawals"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(storePlugin)
  .use(furinInvalidate())
  .use(mcpPlugin)
  .post(
    "/stores/:storeId/withdrawals",
    {
      storeLocale: true,
      body: WithdrawalModel.declareBody,
      response: { 201: WithdrawalModel.declared },
      detail: {
        description:
          "Public, no sign-in: a customer withdraws from a purchase. The answer is the same whether the order exists or not, and a receipt goes to the email. Sending the same withdrawal again records nothing more and answers with its first date. Too many emails never refuse a withdrawal, they only hold its receipt; too many withdrawals from one network address do (429).",
      },
    },
    async ({ body, query, request, server, set, shop }) => {
      set.headers["cache-control"] = "private, no-store";
      return await withdrawalService.declare({
        ...body,
        locale: query.locale,
        organizationId: shop.organizationId,
        storeId: shop.id,
        ip: shopperIp(
          request,
          server,
          env.PROXY_SECRET,
          env.BEHIND_EDGE === "1",
        ),
      });
    },
  )
  .get(
    "/withdrawals",
    {
      member: true,
      query: WithdrawalModel.unmatchedQuery,
      response: {
        200: t.Array(WithdrawalModel.withdrawalResult, { maxItems: TAKE_MAX }),
      },
      mcp: {
        name: "list_unmatched_withdrawals",
        description:
          'List the withdrawals that match no paid order, oldest first: the customer mistyped the order number or the email, or never ordered. Find the order with list_orders { q: "<number, email or name>" }, then mark the withdrawal as handled with update_withdrawal once it is dealt with. The withdrawals that match an order are on that order: list_orders { withdrawal: "OPEN" }.',
      },
    },
    async ({ organizationId, query }) =>
      await withdrawalService.unmatched({ ...query, organizationId }),
  )
  .patch(
    "/withdrawals/:id",
    {
      member: true,
      params: uuidGuard,
      body: WithdrawalModel.updateBody,
      response: { 200: WithdrawalModel.withdrawalResult },
      mcp: {
        name: "update_withdrawal",
        description:
          "Mark a withdrawal as handled, once the merchant refunded it in part, settled it another way or refused it, or open it again with handled false. A full refund of its order (update_order_status) closes it by itself. It moves no money and tells the customer nothing: confirm with the user first.",
      },
    },
    async ({ body, invalidate, organizationId, params }) => {
      invalidate("/orders");
      invalidate("/orders/facets");
      invalidate("/withdrawals");
      return await withdrawalService.update({
        ...body,
        ...params,
        organizationId,
      });
    },
  );
