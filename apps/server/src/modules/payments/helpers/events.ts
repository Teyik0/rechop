import { withTenant } from "@rechop/server/lib/db";
import type Stripe from "stripe";

import { OrderNotFound } from "../../orders/errors";
import { orderService } from "../../orders/service";
import { ours } from "../../orders/stripe";
import type { Payee } from "./account";
import { disconnectPaymentAccount, refreshPaymentAccount } from "./account";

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
    case "charge.dispute.closed":
    case "charge.dispute.created":
    case "charge.dispute.updated":
    case "refund.created":
    case "refund.failed":
    case "refund.updated": {
      const { payment_intent } = event.data.object;
      if (typeof payment_intent !== "string") {
        return;
      }
      const order = await orderService.syncPayment(payee, payment_intent);
      if (
        order instanceof Error &&
        (await orderService.awaitsPayment(payee, payment_intent))
      ) {
        throw new Error(order.detail, { cause: order });
      }
      return;
    }
    default:
  }
}
