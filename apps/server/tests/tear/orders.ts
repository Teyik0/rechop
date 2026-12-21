import type * as OrderModel from "@rechop/server/modules/orders/model";

import { nextIp } from "./clients";
import { stripe } from "./harness";

const { sendStripeEvent } = await import("../utils/helper");

export const CANCEL_LOST: readonly string[] = [
  "ORDER_ALREADY_PAID",
  "ORDER_REQUIRES_REFUND",
  "INVALID_STATUS_TRANSITION",
];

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
