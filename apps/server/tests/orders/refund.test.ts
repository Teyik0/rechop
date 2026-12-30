import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { ordersRouter } from "@rechop/server/modules/orders";
import { eq } from "drizzle-orm";
import Stripe from "stripe";

import { orderTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createSessionCookie,
  createTestVariant,
  delivery,
  expectDefined,
  expectNoDrift,
  LOCALE,
  mockStripe,
  payOrder,
  refundEvent,
  sendStripeEvent,
  stockOf,
  stripeAccountOf,
  WHOLE_PAYMENT,
} from "../utils/helper";
import { createShopper } from "../utils/shoppers";
import { recordPurges } from "../utils/storefront";

const headers = { cookie: await createSessionCookie(testDb) };
const admin = treaty(ordersRouter, { headers });

describe.concurrent("order refunds", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  const paidOrder = async (quantity = 3) => {
    const [variant, shopper] = await Promise.all([
      createTestVariant(testDb, { stock: 10 }),
      createShopper(testDb),
    ]);
    const { data } = await shopper.order({
      items: [{ variantId: variant.id, quantity }],
      delivery,
      locale: LOCALE,
    });
    expectDefined(data);
    const { order } = data;
    await payOrder(order);
    return { order, paymentIntentId: `pi_${order.id}`, variant };
  };

  const refund = (id: string) =>
    admin.orders({ id }).status.patch({ status: "REFUNDED" });

  test("refunds the payment on Stripe, dates it and puts the stock back", async () => {
    const { order, paymentIntentId, variant } = await paidOrder();
    expect(await stockOf(testDb, variant.id)).toBe(7);
    const { result, stale } = await recordPurges(() => refund(order.id));
    expect(result.data).toMatchObject({
      status: "REFUNDED",
      closedAt: expect.any(Date),
    });
    expect(stripe.refund).toHaveBeenCalledWith(
      { payment_intent: paymentIntentId },
      { stripeAccount: `acct_test_${testDb.shopOrganizationId}` },
    );
    expect(await stockOf(testDb, variant.id)).toBe(10);
    expect(stale).toEqual([]);
  });

  test("keeps the stock of a shipped order out of sale", async () => {
    const { order, variant } = await paidOrder();
    const [parcel] = order.fulfillments;
    expectDefined(parcel);
    const prepared = await admin
      .orders({ id: order.id })
      .fulfillments({ fulfillmentId: parcel.id })
      .patch({
        status: "PREPARED",
      });
    expect(prepared.error).toBeNull();
    const shipped = await admin
      .orders({ id: order.id })
      .fulfillments({ fulfillmentId: parcel.id })
      .patch({
        status: "SHIPPED",
        trackingNumber: "6A123",
      });
    expect(shipped.error).toBeNull();
    expect((await refund(order.id)).data).toMatchObject({
      status: "REFUNDED",
      shipping: null,
      fulfillments: [{ status: "SHIPPED", trackingNumber: "6A123" }],
    });
    expect(await stockOf(testDb, variant.id)).toBe(7);
  });

  test("puts the stock of a prepared parcel back on the shelf", async () => {
    const { order, variant } = await paidOrder();
    const [parcel] = order.fulfillments;
    expectDefined(parcel);
    const prepared = await admin
      .orders({ id: order.id })
      .fulfillments({ fulfillmentId: parcel.id })
      .patch({
        status: "PREPARED",
      });
    expect(prepared.error).toBeNull();
    expect((await refund(order.id)).data).toMatchObject({
      status: "REFUNDED",
      fulfillments: [{ status: "CANCELLED", preparedAt: expect.any(Date) }],
    });
    expect(await stockOf(testDb, variant.id)).toBe(10);
    await expectNoDrift(testDb);
  });

  test("puts the stock back once when admins and the webhook refund together", async () => {
    const { order, paymentIntentId, variant } = await paidOrder();
    const [first, second, ...webhooks] = await Promise.all([
      refund(order.id),
      refund(order.id),
      refundEvent(order, paymentIntentId),
      refundEvent(order, paymentIntentId),
    ]);
    for (const { data, error } of [first, second]) {
      expect(data ?? error).toMatchObject(
        data
          ? { id: order.id, status: "REFUNDED" }
          : { status: 409, value: { code: "INVALID_STATUS_TRANSITION" } },
      );
    }
    for (const result of webhooks) {
      expect(result.status).toBe(200);
    }
    expect(
      await testDb.db.query.order.findFirst({ where: { id: order.id } }),
    ).toMatchObject({ status: "REFUNDED" });
    expect(await stockOf(testDb, variant.id)).toBe(10);
  });

  test.each([
    ["a failed refund", () => Promise.resolve({ status: "failed" as const })],
    [
      "a Stripe error",
      () =>
        Promise.reject(new Stripe.errors.StripeAPIError({ message: "down" })),
    ],
  ])("writes nothing after %s", async (_, outcome) => {
    const { order, paymentIntentId, variant } = await paidOrder();
    stripe.refundOutcomes.set(paymentIntentId, outcome);
    const { error } = await refund(order.id);
    expect(error).toMatchObject({
      status: 503,
      value: { code: "REFUND_FAILED" },
    });
    expect(
      await testDb.db.query.order.findFirst({ where: { id: order.id } }),
    ).toMatchObject({ status: "PAID", closedAt: null });
    expect(await stockOf(testDb, variant.id)).toBe(7);
  });

  test("marks the order refunded when Stripe already refunded the charge", async () => {
    const { order, paymentIntentId, variant } = await paidOrder();
    stripe.refunds.set(paymentIntentId, [
      { amount: WHOLE_PAYMENT, status: "succeeded" },
    ]);
    stripe.refundOutcomes.set(paymentIntentId, () =>
      Promise.reject(
        new Stripe.errors.StripeInvalidRequestError({
          code: "charge_already_refunded",
          message: "Charge has already been refunded.",
        }),
      ),
    );
    expect((await refund(order.id)).data).toMatchObject({
      status: "REFUNDED",
    });
    expect(await stockOf(testDb, variant.id)).toBe(10);
  });

  test.each(["pending", "requires_action"] as const)(
    "keeps the order paid while Stripe holds the refund %s",
    async (status) => {
      const { order, paymentIntentId, variant } = await paidOrder();
      stripe.refundOutcomes.set(paymentIntentId, () =>
        Promise.resolve({ status }),
      );
      const { error } = await refund(order.id);
      expect(error).toMatchObject({
        status: 409,
        value: { code: "REFUND_PENDING" },
      });
      expect(
        await testDb.db.query.order.findFirst({ where: { id: order.id } }),
      ).toMatchObject({ status: "PAID", closedAt: null });
      expect(await stockOf(testDb, variant.id)).toBe(7);
    },
  );

  test("refuses an order paid without a Stripe payment, and writes nothing", async () => {
    const { order, paymentIntentId } = await paidOrder();
    await testDb.db
      .update(orderTable)
      .set({ stripePaymentIntentId: null })
      .where(eq(orderTable.id, order.id));
    const { error } = await refund(order.id);
    expect(error).toMatchObject({
      status: 409,
      value: { code: "NO_PAYMENT_TO_REFUND" },
    });
    expect(stripe.refund).not.toHaveBeenCalledWith(
      { payment_intent: paymentIntentId },
      expect.anything(),
    );
  });

  test("says that Stripe refunds no contested payment, and writes nothing", async () => {
    const { order, paymentIntentId, variant } = await paidOrder();
    stripe.refundOutcomes.set(paymentIntentId, () =>
      Promise.reject(
        new Stripe.errors.StripeInvalidRequestError({
          code: "charge_disputed",
          message: "This charge has been charged back.",
          type: "invalid_request_error",
        }),
      ),
    );
    const { error } = await refund(order.id);
    expect(error).toMatchObject({
      status: 409,
      value: { code: "ORDER_DISPUTED" },
    });
    expect(
      await testDb.db.query.order.findFirst({ where: { id: order.id } }),
    ).toMatchObject({ status: "PAID", closedAt: null });
    expect(await stockOf(testDb, variant.id)).toBe(7);
  });

  test("refunds what is left after a partial refund", async () => {
    const { order, paymentIntentId, variant } = await paidOrder();
    stripe.refunds.set(paymentIntentId, [{ amount: 100, status: "succeeded" }]);
    stripe.refundOutcomes.set(paymentIntentId, () => {
      stripe.refunds.set(paymentIntentId, [
        { amount: 100, status: "succeeded" },
      ]);
      return Promise.resolve({ status: "succeeded" });
    });
    expect((await refund(order.id)).data).toMatchObject({
      status: "REFUNDED",
      refundedAmount: order.totalAmount,
    });
    expect(await stockOf(testDb, variant.id)).toBe(10);
  });

  test("says a refund is on its way when Stripe made it but cannot be read", async () => {
    const { order, paymentIntentId, variant } = await paidOrder();
    stripe.afterListRefunds.set(paymentIntentId, () =>
      Promise.reject(new Stripe.errors.StripeAPIError({ message: "down" })),
    );
    const { error } = await refund(order.id);
    expect(error).toMatchObject({
      status: 409,
      value: { code: "REFUND_PENDING" },
    });
    expect(await stockOf(testDb, variant.id)).toBe(7);
    expect((await refundEvent(order, paymentIntentId)).status).toBe(200);
    expect(
      await testDb.db.query.order.findFirst({ where: { id: order.id } }),
    ).toMatchObject({ status: "REFUNDED" });
    expect(await stockOf(testDb, variant.id)).toBe(10);
  });

  test("closes an order lost to a dispute and puts its stock back", async () => {
    const { order, paymentIntentId, variant } = await paidOrder();
    stripe.refunds.set(paymentIntentId, [{ amount: 100, status: "succeeded" }]);
    stripe.disputes.set(paymentIntentId, [
      { amount: WHOLE_PAYMENT, status: "lost" },
    ]);
    const response = await sendStripeEvent({
      type: "charge.dispute.closed",
      account: await stripeAccountOf(testDb, order.id),
      object: { payment_intent: paymentIntentId },
    });
    expect(response.status).toBe(200);
    expect((await admin.orders({ id: order.id }).get()).data).toMatchObject({
      status: "REFUNDED",
      refundedAmount: 100,
      lostAmount: order.totalAmount - 100,
      fulfillments: [{ status: "CANCELLED" }],
    });
    expect(await stockOf(testDb, variant.id)).toBe(10);
  });

  test("ignores the refund of a payment no order holds", async () => {
    const { order } = await paidOrder();
    const response = await refundEvent(order, `pi_${crypto.randomUUID()}`);
    expect(response.status).toBe(200);
  });

  test("shows a customer what they got back, never the dispute", async () => {
    const [variant, shopper] = await Promise.all([
      createTestVariant(testDb, { stock: 10 }),
      createShopper(testDb),
    ]);
    const { data } = await shopper.order({
      items: [{ variantId: variant.id, quantity: 1 }],
      delivery,
      locale: LOCALE,
    });
    expectDefined(data);
    await payOrder(data.order);
    await testDb.db
      .update(orderTable)
      .set({ refundedAmount: 100, disputed: true, lostAmount: 50 })
      .where(eq(orderTable.id, data.order.id));
    const [placed] = (await shopper.orders.get({ query: {} })).data ?? [];
    expect(placed).toMatchObject({ status: "PAID", refundedAmount: 100 });
    expect(placed).not.toContainAnyKeys(["disputed", "lostAmount"]);
    expect(
      (await admin.orders({ id: data.order.id }).get()).data,
    ).toMatchObject({ refundedAmount: 100, disputed: true, lostAmount: 50 });
  });
});

afterAll(() => expectNoDrift(testDb));
