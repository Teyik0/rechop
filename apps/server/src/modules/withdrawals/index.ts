import { env } from "@rechop/server/lib/env";
import { shopperIp } from "@rechop/server/lib/shopper-ip";
import { betterAuthPlugin } from "@rechop/server/plugins/auth.plugin";
import { drizzleErrorPlugin } from "@rechop/server/plugins/drizzle.plugin";
import { validationErrorPlugin } from "@rechop/server/plugins/validation.plugin";
import { furinInvalidate } from "@teyik0/furin";
import { Elysia } from "elysia";

import { mcpPlugin } from "../mcp/tools";
import { uuidGuard } from "../shared";
import { storePlugin } from "../stores/plugin";
import * as WithdrawalModel from "./model";
import { withdrawalService } from "./service";

const declareRouter = new Elysia({
  normalize: false,
  name: "declare-withdrawal",
  tags: ["Withdrawals"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(storePlugin)
  .post(
    "/stores/:storeId/withdrawals",
    {
      storeLocale: true,
      anySite: true,
      body: WithdrawalModel.declareBody,
      response: { 201: WithdrawalModel.declared },
      detail: {
        operationId: "declare_withdrawal",
        description:
          "Public, no sign-in: a customer withdraws from a purchase. It is recorded on the paid order of the store with this number and this email, whatever its age, and a receipt goes to the email; with no such order, or a line it does not hold, nothing is recorded (422). Sending the same withdrawal again records nothing more and answers with its first date. Too many withdrawals from one email only hold the receipt; too many tries from one network address are refused (429).",
      },
    },
    async ({ body, query, request, server, shop }) =>
      await withdrawalService.declare({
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
      }),
  );

const receivedRouter = new Elysia({
  normalize: false,
  name: "received-withdrawals",
  tags: ["Withdrawals"],
})
  .use(drizzleErrorPlugin)
  .use(validationErrorPlugin)
  .use(betterAuthPlugin)
  .use(furinInvalidate())
  .use(mcpPlugin)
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
      return await withdrawalService.update({
        ...body,
        ...params,
        organizationId,
      });
    },
  );

export const withdrawalRouter = new Elysia({
  normalize: false,
  name: "withdrawals",
})
  .use(declareRouter)
  .use(receivedRouter);
