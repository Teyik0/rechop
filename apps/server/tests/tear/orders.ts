import type * as OrderModel from "@rechop/server/modules/orders/model";

import { stripe, testDb } from "./harness";

const { eq, sql } = await import("drizzle-orm");
const { orderTable } = await import("../../drizzle/schema");
const { deployment } = await import("@rechop/server/lib/env");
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

export const seenOrder = ({
  id,
  number,
  status,
  stripeSessionId,
  totalAmount,
}: OrderModel.orderResult) => ({
  id,
  number,
  status,
  stripeSessionId,
  totalAmount,
});
export type SeenOrder = ReturnType<typeof seenOrder>;

const sessionOf = (order: Session) => ({
  mode: "payment",
  id: order.stripeSessionId,
  metadata: { orderId: order.id, deployment },
  payment_status: "paid",
  payment_intent: `pi_${order.id}`,
  amount_total: order.totalAmount,
});

const announced = new Set<string>();

const announce = async (
  type: "checkout.session.completed" | "checkout.session.expired",
  order: Session,
) => {
  const { status } = await sendStripeEvent({
    type,
    account: stripe.sessionAccounts.get(order.stripeSessionId),
    object: sessionOf(order),
  });
  if (status === 200) {
    announced.add(order.stripeSessionId);
  }
  return status;
};

export const sessionState = ({
  stripeSessionId,
}: Pick<Session, "stripeSessionId">) => ({
  session: stripe.statuses.get(stripeSessionId) ?? null,
  announced: announced.has(stripeSessionId),
});

export const payWebhook = async (order: Session) => {
  if (sessionState(order).session === "open") {
    stripe.statuses.set(order.stripeSessionId, "complete");
  }
  return sessionState(order).session === "complete"
    ? await announce("checkout.session.completed", order)
    : null;
};

export const expireWebhook = async (order: Session) => {
  if (sessionState(order).session === "open") {
    stripe.statuses.set(order.stripeSessionId, "expired");
  }
  return sessionState(order).session === "expired"
    ? await announce("checkout.session.expired", order)
    : null;
};

export interface StripeEvent {
  is: "PAID" | "CANCELLED";
  status: number | null;
}

export const sessionExpires = async (order: Session): Promise<StripeEvent> => ({
  is: "CANCELLED",
  status: await expireWebhook(order),
});

export const customerPays = async (order: Session): Promise<StripeEvent> => {
  const status = await payWebhook(order);
  return status === null ? await sessionExpires(order) : { is: "PAID", status };
};

export const whileClosing = async <Reply, Rival>(
  { stripeSessionId }: Pick<Session, "stripeSessionId">,
  moment: "beforeRetrieve" | "beforeExpire" | "afterExpire",
  request: () => PromiseLike<Reply>,
  rival: () => Promise<Rival>,
) => {
  const hooks = stripe[moment === "afterExpire" ? "beforeExpire" : moment];
  const started: Promise<Rival>[] = [];
  const start = async () => {
    if (moment === "afterExpire") {
      await Bun.sleep(0);
    }
    return await rival();
  };
  hooks.set(stripeSessionId, () => {
    hooks.delete(stripeSessionId);
    started.push(start());
    return Promise.resolve();
  });
  const reply = await request();
  hooks.delete(stripeSessionId);
  return { reply, rival: (await Promise.all(started))[0] ?? null };
};

export const travel = async (
  { id, stripeSessionId }: Pick<Session, "id" | "stripeSessionId">,
  to: "complete" | "expired",
) => {
  await testDb.db
    .update(orderTable)
    .set({ expiresAt: sql`now() - interval '1 minute'` })
    .where(eq(orderTable.id, id));
  stripe.statuses.set(stripeSessionId, to);
};

export const disconnectAccount = async (account: string) => {
  const { status } = await sendStripeEvent({
    type: "account.application.deauthorized",
    account,
    object: { object: "application", id: "ca_rechop" },
  });
  return status;
};
