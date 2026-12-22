import { withTenant } from "@rechop/server/lib/db";
import { log } from "evlog";
import type Stripe from "stripe";

import { OrderNotFound } from "../../orders/errors";
import { accountOf } from "../../orders/helpers/payee";
import { orderService } from "../../orders/service";
import { isFullyRefunded, ours } from "../../orders/stripe";
import type { Payee } from "./account";
import { disconnectPaymentAccount, refreshPaymentAccount } from "./account";

async function settleRefund(
  { charge, payment_intent, status }: Stripe.Refund,
  payee: Payee,
) {
  if (status === "failed") {
    log.error({ message: "Stripe refund failed", payment_intent });
  }
  if (
    status === "succeeded" &&
    typeof payment_intent === "string" &&
    typeof charge === "string" &&
    (await isFullyRefunded(charge, accountOf(payee)))
  ) {
    const order = await orderService.handleOrderRefunded(payee, payment_intent);
    if (order instanceof Error) {
      throw new Error(order.detail, { cause: order });
    }
  }
}

export async function settleEvent(event: Stripe.Event, payee: Payee) {
  switch (event.type) {
    case "account.updated":
      await refreshPaymentAccount(payee.organizationId, payee.stripeAccountId);
      return;
    case "account.application.deauthorized":
      await withTenant(payee.organizationId, (tx) =>
        disconnectPaymentAccount(tx, payee.stripeAccountId),
      );
      await orderService.cancelDisconnected(payee);
      return;
    case "checkout.session.completed": {
      const { id, metadata, payment_intent, payment_status, amount_total } =
        event.data.object;
      if (
        payment_status === "unpaid" ||
        !(ours(metadata) && metadata?.orderId)
      ) {
        return;
      }
      const order = await orderService.handleOrderPaid(payee, {
        id: metadata.orderId,
        stripeSessionId: id,
        stripePaymentIntentId:
          typeof payment_intent === "string" ? payment_intent : null,
        amountTotal: amount_total,
      });
      if (order instanceof OrderNotFound) {
        return;
      }
      if (order instanceof Error) {
        throw new Error(order.detail, { cause: order });
      }
      return;
    }
    case "checkout.session.async_payment_failed":
    case "checkout.session.expired": {
      const { id, metadata } = event.data.object;
      if (ours(metadata) && metadata?.orderId) {
        await orderService.cancelPending(payee, {
          id: metadata.orderId,
          stripeSessionId: id,
        });
      }
      return;
    }
    case "refund.created":
    case "refund.failed":
    case "refund.updated":
      await settleRefund(event.data.object, payee);
      return;
    default:
  }
}
