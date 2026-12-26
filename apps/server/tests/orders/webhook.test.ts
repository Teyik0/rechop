import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";

import { deployment } from "@rechop/server/lib/env";
import type { OrderStatus } from "@rechop/server/modules/orders/model";
import { log } from "evlog";
import Stripe from "stripe";

import type { orderTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createTestOrder,
  createTestUser,
  expectDefined,
  expectNoDrift,
  mockStripe,
  sendStripeEvent,
  stripeAccountOf,
  WHOLE_PAYMENT,
} from "../utils/helper";
import { recordPurges } from "../utils/storefront";

describe.concurrent("Stripe webhook", () => {
  let userId: string;
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    expect(Bun.env.NODE_ENV).not.toBe("production");
    stripe = await mockStripe();
    userId = await createTestUser(testDb);
  });

  afterAll(() => {
    stripe.restore();
  });

  const createOrder = async (status?: OrderStatus) =>
    createTestOrder(testDb, await createTestUser(testDb), status);

  const send = async (
    type: string,
    session: Record<string, unknown>,
    secret?: string,
  ) =>
    (
      await sendStripeEvent({
        type,
        account: await stripeAccountOf(testDb, String(session.orderId)),
        object: { mode: "payment", ...session, orderId: undefined },
        secret,
      })
    ).status;

  const expectOrder = async (
    id: string,
    expected: Partial<typeof orderTable.$inferSelect>,
  ) => {
    const order = await testDb.db.query.order.findFirst({ where: { id } });
    expectDefined(order);
    expect(order).toMatchObject(expected);
  };

  const refundsOf = (paymentIntentId: string) =>
    stripe.refund.mock.calls.filter(
      ([params]) => params?.payment_intent === paymentIntentId,
    );

  const withFeeTwice = (payment_intent: string) => {
    const call: Parameters<typeof stripe.refund> = [
      { payment_intent, refund_application_fee: true },
      { stripeAccount: `acct_test_${testDb.shopOrganizationId}` },
    ];
    return [call, call];
  };

  const sessionOf = (order: {
    id: string;
    stripeSessionId: string;
    totalAmount: number;
  }) => ({
    orderId: order.id,
    id: order.stripeSessionId,
    metadata: { orderId: order.id, deployment },
    payment_status: "paid",
    payment_intent: `pi_${order.id}`,
    amount_total: order.totalAmount,
  });

  test("completed marks the order PAID, also when delivered twice", async () => {
    const order = await createOrder();
    const paid = {
      status: "PAID",
      stripePaymentIntentId: `pi_${order.id}`,
    } as const;
    const session = sessionOf(order);
    expect(await send("checkout.session.completed", session)).toBe(200);
    await expectOrder(order.id, paid);
    expect(await send("checkout.session.completed", session)).toBe(200);
    await expectOrder(order.id, paid);
  });

  test("completed but unpaid keeps the order PENDING", async () => {
    const order = await createOrder();
    expect(
      await send("checkout.session.completed", {
        ...sessionOf(order),
        payment_status: "unpaid",
      }),
    ).toBe(200);
    await expectOrder(order.id, { status: "PENDING" });
  });

  test.each([
    "checkout.session.expired",
    "checkout.session.async_payment_failed",
  ])("%s cancels only a PENDING order", async (type) => {
    const pending = await createOrder();
    const paid = await createOrder("PAID");
    expect(await send(type, sessionOf(pending))).toBe(200);
    expect(await send(type, sessionOf(paid))).toBe(200);
    await expectOrder(pending.id, { status: "CANCELLED" });
    await expectOrder(paid.id, { status: "PAID" });
  });

  test("an expired checkout of the last unit refreshes its page and the listings", async () => {
    const order = await createTestOrder(
      testDb,
      await createTestUser(testDb),
      "PENDING",
      {},
      1,
    );
    const { result, stale } = await recordPurges(() =>
      send("checkout.session.expired", sessionOf(order)),
    );
    expect(result).toBe(200);
    expect(stale).toEqual([
      `org:${testDb.shopOrganizationId}:products`,
      expect.stringContaining("product:"),
    ]);
  });

  test("a duplicate completed event does not revert a refund", async () => {
    const order = await createOrder("REFUNDED");
    expect(await send("checkout.session.completed", sessionOf(order))).toBe(
      200,
    );
    await expectOrder(order.id, { status: "REFUNDED" });
  });

  test("a paid amount other than the order total is refunded and cancels the order", async () => {
    const order = await createOrder();
    const mismatched = {
      ...sessionOf(order),
      amount_total: order.totalAmount - 1,
    };
    expect(await send("checkout.session.completed", mismatched)).toBe(500);
    await expectOrder(order.id, { status: "CANCELLED" });
    stripe.refundOutcomes.set(mismatched.payment_intent, () =>
      Promise.reject(
        new Stripe.errors.StripeInvalidRequestError({
          code: "charge_already_refunded",
          message: "Charge has already been refunded.",
        }),
      ),
    );
    expect(await send("checkout.session.completed", mismatched)).toBe(200);
    expect(
      await send("refund.created", {
        orderId: order.id,
        payment_intent: mismatched.payment_intent,
      }),
    ).toBe(200);
    await expectOrder(order.id, {
      status: "CANCELLED",
      stripePaymentIntentId: null,
      refundedAmount: 0,
    });
    expect(refundsOf(mismatched.payment_intent)).toEqual(
      withFeeTwice(mismatched.payment_intent),
    );
  });

  test("a payment of another amount that reaches a cancelled order is refunded, never recorded", async () => {
    const order = await createOrder("CANCELLED");
    const mismatched = {
      ...sessionOf(order),
      amount_total: order.totalAmount - 1,
    };
    stripe.refundOutcomes.set(mismatched.payment_intent, () =>
      Promise.resolve({ status: "failed" }),
    );
    expect(await send("checkout.session.completed", mismatched)).toBe(500);
    stripe.refundOutcomes.delete(mismatched.payment_intent);
    expect(await send("checkout.session.completed", mismatched)).toBe(200);
    expect(refundsOf(mismatched.payment_intent)).toEqual(
      withFeeTwice(mismatched.payment_intent),
    );
    await expectOrder(order.id, {
      status: "CANCELLED",
      paidAt: null,
      stripePaymentIntentId: null,
      refundedAmount: 0,
    });
  });

  test.each(["failed", "pending"] as const)(
    "a mismatch refund left %s keeps the order PENDING for the retry",
    async (status) => {
      const order = await createOrder();
      const mismatched = {
        ...sessionOf(order),
        amount_total: order.totalAmount - 1,
      };
      stripe.refundOutcomes.set(mismatched.payment_intent, () =>
        Promise.resolve({ status }),
      );
      expect(await send("checkout.session.completed", mismatched)).toBe(500);
      await expectOrder(order.id, { status: "PENDING" });
    },
  );

  test("a paid session without amount_total is rejected and keeps the order PENDING", async () => {
    const order = await createOrder();
    expect(
      await send("checkout.session.completed", {
        ...sessionOf(order),
        amount_total: null,
      }),
    ).toBe(500);
    await expectOrder(order.id, { status: "PENDING" });
  });

  test("session and order mismatch is ignored and writes nothing", async () => {
    const order = await createOrder();
    const other = await createOrder();
    expect(
      await send("checkout.session.completed", {
        ...sessionOf(order),
        metadata: { orderId: other.id, deployment },
      }),
    ).toBe(200);
    await expectOrder(order.id, { status: "PENDING" });
    await expectOrder(other.id, { status: "PENDING" });
  });

  const refundOf = (
    order: { id: string; stripePaymentIntentId: string | null },
    status = "succeeded",
    amount = WHOLE_PAYMENT,
  ) => {
    expectDefined(order.stripePaymentIntentId);
    stripe.refunds.set(order.stripePaymentIntentId, [{ amount, status }]);
    return {
      orderId: order.id,
      object: "refund",
      payment_intent: order.stripePaymentIntentId,
      status,
    };
  };

  test("a succeeded refund marks the order REFUNDED, also when delivered twice", async () => {
    const order = await createTestOrder(testDb, userId, "PAID", {
      shipping: "SHIPPED",
      stripePaymentIntentId: `pi_${crypto.randomUUID()}`,
    });
    expect(await send("refund.created", refundOf(order))).toBe(200);
    expect(await send("refund.updated", refundOf(order))).toBe(200);
    await expectOrder(order.id, { status: "REFUNDED" });
  });

  test("a pending refund waits for Stripe to confirm it", async () => {
    const order = await createTestOrder(testDb, userId, "PAID", {
      stripePaymentIntentId: `pi_${crypto.randomUUID()}`,
    });
    expect(await send("refund.created", refundOf(order, "pending"))).toBe(200);
    await expectOrder(order.id, { status: "PAID" });
    const logged = spyOn(log, "error");
    const failed = refundOf(order, "failed");
    expect(await send("refund.failed", failed)).toBe(200);
    expect(logged).toHaveBeenCalledWith(
      expect.objectContaining({ payment_intent: failed.payment_intent }),
    );
    logged.mockRestore();
    await expectOrder(order.id, { status: "PAID" });
    expect(await send("refund.updated", refundOf(order))).toBe(200);
    await expectOrder(order.id, { status: "REFUNDED" });
  });

  test("a partial refund keeps the order PAID until the balance is refunded too", async () => {
    const order = await createTestOrder(testDb, userId, "PAID", {
      stripePaymentIntentId: `pi_${crypto.randomUUID()}`,
    });
    const part = refundOf(order, "succeeded", 100);
    expect(await send("refund.created", part)).toBe(200);
    await expectOrder(order.id, { status: "PAID", refundedAmount: 100 });
    stripe.refunds.set(part.payment_intent, [
      { amount: 100, status: "succeeded" },
      { amount: order.totalAmount - 100, status: "succeeded" },
    ]);
    expect(await send("refund.created", part)).toBe(200);
    await expectOrder(order.id, {
      status: "REFUNDED",
      refundedAmount: order.totalAmount,
    });
  });

  test("a refund that fails after it succeeded is owed again", async () => {
    const order = await createTestOrder(testDb, userId, "PAID", {
      stripePaymentIntentId: `pi_${crypto.randomUUID()}`,
    });
    expect(await send("refund.created", refundOf(order))).toBe(200);
    expect(await send("refund.failed", refundOf(order, "failed"))).toBe(200);
    await expectOrder(order.id, { status: "REFUNDED", refundedAmount: 0 });
  });

  test("a dispute is open, then won, or lost for what the bank took back", async () => {
    const order = await createTestOrder(testDb, userId, "PAID", {
      stripePaymentIntentId: `pi_${crypto.randomUUID()}`,
    });
    const { stripePaymentIntentId } = order;
    expectDefined(stripePaymentIntentId);
    const dispute = async (type: string, status: string, amount = 100) => {
      stripe.disputes.set(stripePaymentIntentId, [{ amount, status }]);
      return await send(`charge.dispute.${type}`, {
        orderId: order.id,
        payment_intent: stripePaymentIntentId,
      });
    };
    expect(await dispute("created", "needs_response")).toBe(200);
    await expectOrder(order.id, { status: "PAID", disputed: true });
    expect(await dispute("updated", "under_review")).toBe(200);
    await expectOrder(order.id, { disputed: true, lostAmount: 0 });
    expect(await dispute("closed", "won")).toBe(200);
    await expectOrder(order.id, { disputed: false, lostAmount: 0 });
    expect(await dispute("closed", "lost")).toBe(200);
    await expectOrder(order.id, { disputed: false, lostAmount: 100 });
    expect(await dispute("closed", "lost", WHOLE_PAYMENT)).toBe(200);
    await expectOrder(order.id, {
      status: "REFUNDED",
      refundedAmount: 0,
      lostAmount: order.totalAmount,
    });
  });

  test("a dispute delivered before its payment is retried until the order is paid", async () => {
    const order = await createOrder();
    const session = sessionOf(order);
    stripe.disputes.set(session.payment_intent, [
      { amount: WHOLE_PAYMENT, status: "needs_response" },
    ]);
    const dispute = {
      orderId: order.id,
      payment_intent: session.payment_intent,
    };
    expect(await send("charge.dispute.created", dispute)).toBe(500);
    expect(await send("checkout.session.completed", session)).toBe(200);
    expect(await send("charge.dispute.created", dispute)).toBe(200);
    await expectOrder(order.id, { status: "PAID", disputed: true });
  });

  test("a refund whose payment is recorded while it is handled is retried", async () => {
    const order = await createOrder();
    const session = sessionOf(order);
    const refund = refundOf({
      ...order,
      stripePaymentIntentId: session.payment_intent,
    });
    stripe.beforeRetrievePayment.set(session.payment_intent, async () => {
      expect(await send("checkout.session.completed", session)).toBe(200);
    });
    expect(await send("refund.created", refund)).toBe(500);
    const refunded = {
      status: "REFUNDED",
      refundedAmount: order.totalAmount,
    } as const;
    await expectOrder(order.id, refunded);
    expect(await send("refund.created", refund)).toBe(200);
    await expectOrder(order.id, refunded);
  });

  test("a slow read of Stripe never overwrites a newer one", async () => {
    const order = await createTestOrder(testDb, userId, "PAID", {
      stripePaymentIntentId: `pi_${crypto.randomUUID()}`,
    });
    const { stripePaymentIntentId } = order;
    expectDefined(stripePaymentIntentId);
    const first = refundOf(order, "succeeded", 100);
    stripe.afterListRefunds.set(stripePaymentIntentId, async () => {
      const second = refundOf(order, "succeeded", 300);
      expect(await send("refund.created", second)).toBe(200);
      await expectOrder(order.id, { refundedAmount: 300 });
    });
    expect(await send("refund.created", first)).toBe(200);
    expect(stripe.afterListRefunds.has(stripePaymentIntentId)).toBe(false);
    await expectOrder(order.id, { status: "PAID", refundedAmount: 300 });
  });

  test("a payment that reaches a cancelled order is refunded once, fee included", async () => {
    const order = await createOrder("CANCELLED");
    const session = sessionOf(order);
    stripe.refundOutcomes.set(session.payment_intent, () =>
      Promise.reject(new Error("down")),
    );
    expect(await send("checkout.session.completed", session)).toBe(500);
    await expectOrder(order.id, {
      status: "CANCELLED",
      stripePaymentIntentId: session.payment_intent,
      refundedAmount: 0,
    });
    stripe.refundOutcomes.delete(session.payment_intent);
    expect(await send("checkout.session.completed", session)).toBe(200);
    expect(await send("checkout.session.completed", session)).toBe(200);
    await expectOrder(order.id, {
      status: "CANCELLED",
      refundedAmount: order.totalAmount,
    });
    expect(refundsOf(session.payment_intent)).toEqual(
      withFeeTwice(session.payment_intent),
    );
  });

  test("a late payment that carried no fee is refunded without one", async () => {
    const order = await createTestOrder(
      testDb,
      await createTestUser(testDb),
      "CANCELLED",
      { applicationFeeAmount: 0 },
    );
    const session = sessionOf(order);
    expect(await send("checkout.session.completed", session)).toBe(200);
    expect(refundsOf(session.payment_intent)).toEqual([
      [
        { payment_intent: session.payment_intent },
        { stripeAccount: `acct_test_${testDb.shopOrganizationId}` },
      ],
    ]);
  });

  test("a late payment the merchant refunded first gives Rechop's fee back too", async () => {
    const order = await createOrder("CANCELLED");
    const session = sessionOf(order);
    const fee = { id: `fee_${order.id}`, amount: 50, amount_refunded: 0 };
    stripe.fees.set(session.payment_intent, fee);
    stripe.refunds.set(session.payment_intent, [
      { amount: WHOLE_PAYMENT, status: "succeeded" },
    ]);
    stripe.refundOutcomes.set(session.payment_intent, () =>
      Promise.reject(
        new Stripe.errors.StripeInvalidRequestError({
          code: "charge_already_refunded",
          message: "Charge has already been refunded.",
        }),
      ),
    );
    stripe.returnFee.mockRejectedValueOnce(new Error("down"));
    expect(await send("checkout.session.completed", session)).toBe(500);
    expect(await send("checkout.session.completed", session)).toBe(200);
    expect(stripe.returnFee.mock.calls.filter(([id]) => id === fee.id)).toEqual(
      [[fee.id], [fee.id]],
    );
    await expectOrder(order.id, {
      status: "CANCELLED",
      refundedAmount: order.totalAmount,
    });
  });

  test("the pending refund of a late payment is counted once Stripe confirms it", async () => {
    const order = await createOrder("CANCELLED");
    const session = sessionOf(order);
    stripe.refundOutcomes.set(session.payment_intent, () =>
      Promise.resolve({ status: "pending" }),
    );
    expect(await send("checkout.session.completed", session)).toBe(200);
    await expectOrder(order.id, { status: "CANCELLED", refundedAmount: 0 });
    const confirmed = refundOf({
      ...order,
      stripePaymentIntentId: session.payment_intent,
    });
    expect(await send("refund.updated", confirmed)).toBe(200);
    await expectOrder(order.id, {
      status: "CANCELLED",
      refundedAmount: order.totalAmount,
    });
  });

  test("a refund delivered before its payment is retried until the order is paid", async () => {
    const order = await createOrder();
    const session = sessionOf(order);
    const refund = refundOf({
      ...order,
      stripePaymentIntentId: session.payment_intent,
    });
    expect(await send("refund.created", refund)).toBe(500);
    await expectOrder(order.id, { status: "PENDING" });
    expect(await send("checkout.session.completed", session)).toBe(200);
    expect(await send("refund.created", refund)).toBe(200);
    await expectOrder(order.id, { status: "REFUNDED" });
  });

  test("a payment completed after its checkout was cancelled is refunded once, also when delivered twice", async () => {
    const order = await createOrder();
    const session = sessionOf(order);
    expect(await send("checkout.session.expired", session)).toBe(200);
    expect(await send("checkout.session.completed", session)).toBe(200);
    expect(await send("checkout.session.completed", session)).toBe(200);
    await expectOrder(order.id, {
      status: "CANCELLED",
      stripePaymentIntentId: session.payment_intent,
      refundedAmount: order.totalAmount,
    });
    expect(refundsOf(session.payment_intent)).toHaveLength(1);
  });

  test("a failed refund of a payment completed after its cancel is retried with the event", async () => {
    const order = await createOrder();
    const session = sessionOf(order);
    expect(await send("checkout.session.expired", session)).toBe(200);
    stripe.refundOutcomes.set(session.payment_intent, () =>
      Promise.resolve({ status: "failed" }),
    );
    expect(await send("checkout.session.completed", session)).toBe(500);
    await expectOrder(order.id, {
      status: "CANCELLED",
      refundedAmount: 0,
    });
    stripe.refundOutcomes.delete(session.payment_intent);
    expect(await send("checkout.session.completed", session)).toBe(200);
    await expectOrder(order.id, {
      status: "CANCELLED",
      stripePaymentIntentId: session.payment_intent,
      refundedAmount: order.totalAmount,
    });
    expect(refundsOf(session.payment_intent)).toHaveLength(2);
  });

  test("an event of an unknown account, or of the platform, changes nothing", async () => {
    const order = await createOrder();
    const { orderId, ...session } = sessionOf(order);
    const responses = await Promise.all(
      [`acct_${crypto.randomUUID()}`, undefined].map((account) =>
        sendStripeEvent({
          type: "checkout.session.completed",
          account,
          object: { mode: "payment", ...session },
        }),
      ),
    );
    expect(responses.map(({ status }) => status)).toEqual([200, 200]);
    await expectOrder(orderId, { status: "PENDING" });
  });

  test("a live event changes nothing under a test key, and the same one in test mode settles", async () => {
    const order = await createOrder();
    const { orderId, ...session } = sessionOf(order);
    const event = {
      type: "checkout.session.completed",
      account: await stripeAccountOf(testDb, orderId),
      object: { mode: "payment", ...session },
    };
    const live = await sendStripeEvent({ ...event, livemode: true });
    expect(live.status).toBe(200);
    await expectOrder(orderId, {
      status: "PENDING",
      stripePaymentIntentId: null,
    });
    const settled = await sendStripeEvent({ ...event, livemode: false });
    expect(settled.status).toBe(200);
    await expectOrder(orderId, { status: "PAID" });
  });

  test("an event of another deployment, or without its mark, changes nothing", async () => {
    const order = await createOrder();
    const paid = await createOrder("PAID");
    const marks = [
      { orderId: order.id, deployment: "dashboard-pr-1.rechop.app" },
      { orderId: order.id },
    ];
    const statuses = await Promise.all(
      marks.flatMap((metadata) =>
        (
          ["checkout.session.completed", "checkout.session.expired"] as const
        ).map((type) => send(type, { ...sessionOf(order), metadata })),
      ),
    );
    expect(statuses).toEqual([200, 200, 200, 200]);
    await expectOrder(order.id, { status: "PENDING" });
    const refund = refundOf({
      id: paid.id,
      stripePaymentIntentId: `pi_${paid.id}`,
    });
    stripe.paymentDeployments.set(
      refund.payment_intent,
      "dashboard-pr-1.rechop.app",
    );
    expect(await send("refund.created", refund)).toBe(200);
    await expectOrder(paid.id, { status: "PAID" });
  });

  test("an invalid signature is rejected", async () => {
    const order = await createOrder();
    expect(
      await send(
        "checkout.session.completed",
        sessionOf(order),
        "whsec_invalid",
      ),
    ).toBe(400);
    await expectOrder(order.id, { status: "PENDING" });
  });
});

afterAll(() => expectNoDrift(testDb));
