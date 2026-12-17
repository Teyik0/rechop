import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { ordersRouter } from "@rechop/server/modules/orders";
import { orderService } from "@rechop/server/modules/orders/service";
import { eq } from "drizzle-orm";
import Stripe from "stripe";

import { orderTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import type { Shopper } from "../utils/helper";
import {
  createSessionCookie,
  createShopper,
  createTestVariant,
  expectDefined,
  expectNoDrift,
  LOCALE,
  mockStripe,
  shippingAddress,
  stockOf,
} from "../utils/helper";
import { recordPurges } from "../utils/storefront";

const headers = { cookie: await createSessionCookie(testDb) };
const admin = treaty(ordersRouter, { headers });

describe.concurrent("order refunds", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;
  let shopper: Shopper;

  beforeAll(async () => {
    stripe = await mockStripe();
    shopper = await createShopper(testDb);
  });

  afterAll(() => {
    stripe.restore();
  });

  const paidOrder = async (quantity = 3) => {
    const variant = await createTestVariant(testDb, { stock: 10 });
    const { data } = await shopper.orders.checkout.post({
      items: [{ variantId: variant.id, quantity }],
      shippingAddress,
      locale: LOCALE,
    });
    expectDefined(data);
    const { order } = data;
    const paymentIntentId = `pi_${order.id}`;
    await orderService.handleOrderPaid(
      order.stripeSessionId,
      order.id,
      paymentIntentId,
      order.totalAmount,
    );
    return { order, paymentIntentId, variant };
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
    expect(stripe.refund).toHaveBeenCalledWith({
      payment_intent: paymentIntentId,
    });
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
      orderService.handleOrderRefunded(paymentIntentId),
      orderService.handleOrderRefunded(paymentIntentId),
    ]);
    for (const { data, error } of [first, second]) {
      expect(data ?? error).toMatchObject(
        data
          ? { id: order.id, status: "REFUNDED" }
          : { status: 409, value: { code: "INVALID_STATUS_TRANSITION" } },
      );
    }
    for (const result of webhooks) {
      expect(result).toMatchObject({ id: order.id, status: "REFUNDED" });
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
      status: 502,
      value: { code: "REFUND_FAILED" },
    });
    expect(
      await testDb.db.query.order.findFirst({ where: { id: order.id } }),
    ).toMatchObject({ status: "PAID", closedAt: null });
    expect(await stockOf(testDb, variant.id)).toBe(7);
  });

  test("marks the order refunded when Stripe already refunded the charge", async () => {
    const { order, paymentIntentId, variant } = await paidOrder();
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
    expect(stripe.refund).not.toHaveBeenCalledWith({
      payment_intent: paymentIntentId,
    });
  });

  test("returns ORDER_NOT_FOUND for an unknown payment", async () => {
    expect(
      await orderService.handleOrderRefunded(`pi_${crypto.randomUUID()}`),
    ).toMatchObject({ status: 404, code: "ORDER_NOT_FOUND" });
  });
});

afterAll(() => expectNoDrift(testDb));
