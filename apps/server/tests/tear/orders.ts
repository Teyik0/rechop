import type * as OrderModel from "@rechop/server/modules/orders/model";

import { nextIp } from "./clients";
import { stripe } from "./harness";

const { sendStripeEvent } = await import("../utils/helper");

type Session = Pick<
  OrderModel.orderResult,
  "id" | "stripeSessionId" | "totalAmount"
>;

const sessionOf = (order: Session) => ({
  mode: "payment",
  id: order.stripeSessionId,
  metadata: { orderId: order.id },
  payment_status: "paid",
  payment_intent: `pi_${order.id}`,
  amount_total: order.totalAmount,
});

/**
 * The customer pays: Stripe completes the session, then sends checkout.session.completed
 * (again for a session already complete, as a retried delivery). An expired session takes no
 * payment and sends nothing: null.
 */
export const payWebhook = async (order: Session) => {
  if (stripe.statuses.get(order.stripeSessionId) === "open") {
    stripe.statuses.set(order.stripeSessionId, "complete");
  }
  if (stripe.statuses.get(order.stripeSessionId) !== "complete") {
    return null;
  }
  const { status } = await sendStripeEvent(
    "checkout.session.completed",
    sessionOf(order),
    nextIp(),
  );
  return status;
};

/** The session times out: Stripe expires it and sends checkout.session.expired; null if it was not open. */
export const expireWebhook = async (order: Session) => {
  if (stripe.statuses.get(order.stripeSessionId) !== "open") {
    return null;
  }
  stripe.statuses.set(order.stripeSessionId, "expired");
  const { status } = await sendStripeEvent(
    "checkout.session.expired",
    sessionOf(order),
    nextIp(),
  );
  return status;
};

/** A full refund made in Stripe succeeds and Stripe sends refund.created; null for an order never paid. */
export const refundWebhook = async (
  order: Pick<OrderModel.orderResult, "id" | "stripePaymentIntentId">,
) => {
  if (!order.stripePaymentIntentId) {
    return null;
  }
  const { status } = await sendStripeEvent(
    "refund.created",
    {
      id: `re_${order.id}`,
      object: "refund",
      status: "succeeded",
      payment_intent: order.stripePaymentIntentId,
      charge: `ch_${order.id}`,
    },
    nextIp(),
  );
  return status;
};
