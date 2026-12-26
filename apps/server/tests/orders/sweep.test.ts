import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { deployment } from "@rechop/server/lib/env";
import { cartRouter } from "@rechop/server/modules/carts";
import { legalRouter } from "@rechop/server/modules/legal";
import { DEMO_SIREN } from "@rechop/server/modules/legal/constants";
import { ordersRouter } from "@rechop/server/modules/orders";
import { STALE_BATCH } from "@rechop/server/modules/orders/constants";
import {
  rereadPayments,
  sweepOrders,
} from "@rechop/server/modules/orders/sweep";
import { storeRouter } from "@rechop/server/modules/stores";
import { eq, inArray } from "drizzle-orm";

import {
  fulfillmentTable,
  orderTable,
  paymentAccountTable,
  sellerTable,
} from "../../drizzle/schema";
import { testDb } from "../setup";
import { sentEmails, slow, tooFast, unreachable } from "../utils/auth-services";
import { foreignProduct } from "../utils/foreign";
import {
  business,
  createMember,
  createMerchantOrder,
  createSessionCookie,
  createTestOrder,
  createTestUser,
  expectDefined,
  expectNoDrift,
  mockStripe,
  payOrder,
  refundEvent,
  sessionEvent,
  sessionOf,
  stripeAccountOf,
} from "../utils/helper";
import { advance, openPickup, openShop, SHIPPED } from "../utils/parcels";

const HOUR = 3_600_000;

const cookie = await createSessionCookie(testDb);
const { orders } = treaty(ordersRouter, { headers: { cookie } });
const { stores } = treaty(storeRouter, { headers: { cookie } });

describe("Order sweep", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  const read = async (id: string) => {
    const { data, error } = await orders({ id }).get();
    expect(error).toBeNull();
    expectDefined(data);
    return data;
  };

  const ago = (hours: number) => new Date(Date.now() - hours * HOUR);

  const setOrder = (
    id: string,
    values: Partial<typeof orderTable.$inferInsert>,
  ) => testDb.db.update(orderTable).set(values).where(eq(orderTable.id, id));

  const confirmationsOf = (id: string) =>
    sentEmails.filter(
      ({ key }) => key === `${deployment}/order-confirmed/${id}`,
    );

  const shipmentsOf = (parcelId: string) =>
    sentEmails.filter(
      ({ key }) => key === `${deployment}/order-shipped/${parcelId}`,
    );

  const paidUnheard = async (order: { id: string; totalAmount: number }) => {
    const session = await sessionOf(testDb, order.id);
    stripe.statuses.set(session, "complete");
    stripe.amounts.set(session, order.totalAmount);
    stripe.paymentIntents.set(session, `pi_${order.id}`);
    await setOrder(order.id, { expiresAt: ago(1) });
  };

  const placed = async (status: "PAID" | "PENDING" = "PENDING") =>
    await createTestOrder(testDb, await createTestUser(testDb), status);

  const payUnsent = async (order: {
    buyerEmail: string;
    id: string;
    totalAmount: number;
  }) => {
    unreachable.add(order.buyerEmail);
    const { status } = await sessionEvent("checkout.session.completed", order);
    unreachable.delete(order.buyerEmail);
    expect(status).toBe(500);
  };

  test.serial(
    "pays an order whose event was lost, and emails its buyer once",
    async () => {
      const shop = await openShop();
      const pepper = await shop.stockAt({ near: 3 });
      const order = await shop.place(
        [{ variantId: pepper.id, quantity: 1 }],
        false,
      );
      expect(order.status).toBe("PENDING");
      await paidUnheard(order);
      await Promise.all([sweepOrders(), sweepOrders()]);
      expect(await read(order.id)).toMatchObject({
        status: "PAID",
        stripePaymentIntentId: `pi_${order.id}`,
        notEmailed: false,
      });
      await payOrder(order);
      await setOrder(order.id, { paidAt: ago(1) });
      await sweepOrders();
      expect(confirmationsOf(order.id)).toHaveLength(1);
      await expectNoDrift(testDb);
    },
  );

  test.serial(
    "cancels an order whose session expired, and leaves one not expired yet",
    async () => {
      const [lapsed, live] = await Promise.all([placed(), placed()]);
      const session = await sessionOf(testDb, lapsed.id);
      stripe.statuses.set(session, "expired");
      await setOrder(lapsed.id, { expiresAt: ago(1) });
      await sweepOrders();
      expect((await read(lapsed.id)).status).toBe("CANCELLED");
      expect((await read(live.id)).status).toBe("PENDING");
      expect(confirmationsOf(lapsed.id)).toEqual([]);
    },
  );

  test.serial(
    "reaches an order behind a full batch Stripe cannot answer for",
    async () => {
      const stuck = await Promise.all(
        Array.from({ length: STALE_BATCH }, () => placed()),
      );
      for (const { stripeSessionId } of stuck) {
        stripe.unreadable.add(stripeSessionId);
      }
      await testDb.db
        .update(orderTable)
        .set({ expiresAt: ago(1) })
        .where(
          inArray(
            orderTable.id,
            stuck.map(({ id }) => id),
          ),
        );
      const last = await placed();
      await paidUnheard(last);
      await sweepOrders();
      expect((await read(last.id)).status).toBe("PAID");
      for (const { stripeSessionId } of stuck) {
        stripe.unreadable.delete(stripeSessionId);
        stripe.statuses.set(stripeSessionId, "expired");
      }
      await sweepOrders();
      const left = await Promise.all(stuck.map(({ id }) => read(id)));
      expect(new Set(left.map(({ status }) => status))).toEqual(
        new Set(["CANCELLED"]),
      );
    },
  );

  test.serial(
    "sweeps every merchant, a disconnected one too, without asking Stripe for it",
    async () => {
      const merchant = await foreignProduct();
      const gone = await createMerchantOrder(testDb, {
        organizationId: merchant.organizationId,
        userId: await createTestUser(testDb),
        variantId: merchant.variantId,
      });
      stripe.unreadable.add(gone.stripeSessionId);
      await setOrder(gone.id, { expiresAt: ago(1) });
      await testDb.db
        .update(paymentAccountTable)
        .set({ status: "DISCONNECTED" })
        .where(eq(paymentAccountTable.id, gone.paymentAccountId));
      const other = await placed();
      await paidUnheard(other);
      await sweepOrders();
      const { data } = await treaty(ordersRouter, {
        headers: { cookie: merchant.cookie },
      })
        .orders({ id: gone.id })
        .get();
      expect(data?.status).toBe("CANCELLED");
      expect((await read(other.id)).status).toBe("PAID");
    },
  );

  test.serial(
    "sends a confirmation that failed again, once, with the reply address of the store",
    async () => {
      const shop = await openShop();
      const { error } = await stores({ storeId: shop.store.id }).patch(
        { contactEmail: "bonjour@boutique.example" },
        { headers: { "x-version": shop.store.version } },
      );
      expect(error).toBeNull();
      const pepper = await shop.stockAt({ near: 3 });
      const order = await shop.place(
        [{ variantId: pepper.id, quantity: 1 }],
        false,
      );
      const { email } = order.customer;
      await payUnsent({ ...order, buyerEmail: email });
      expect(await read(order.id)).toMatchObject({
        status: "PAID",
        notEmailed: false,
      });
      unreachable.add(email);
      await sweepOrders();
      unreachable.delete(email);
      expect(confirmationsOf(order.id)).toEqual([]);
      tooFast.add(email);
      await Promise.all([sweepOrders(), sweepOrders()]);
      await sweepOrders();
      const [sent, ...more] = confirmationsOf(order.id);
      expect(more).toEqual([]);
      expect(sent).toMatchObject({
        reply_to: "bonjour@boutique.example",
        to: email,
      });
      expect(sent?.html).toContain("mailto:bonjour@boutique.example");
    },
  );

  test.serial(
    "replies go to the store's address, else to its real business, else nowhere",
    async () => {
      const confirmation = async (sells: {
        by?: "BUSINESS" | "DEMO";
        repliesTo?: string;
      }) => {
        const merchant = await foreignProduct();
        const { organizationId, variantId } = merchant;
        const headers = { cookie: merchant.cookie };
        if (sells.by) {
          const { error } = await treaty(legalRouter, { headers }).seller.put(
            { ...business, email: "ventes#uk+a@boutique.example" },
            { headers: { "x-version": 0 } },
          );
          expect(error).toBeNull();
        }
        if (sells.by === "DEMO") {
          await testDb.db
            .update(sellerTable)
            .set({ siren: DEMO_SIREN })
            .where(eq(sellerTable.organizationId, organizationId));
        }
        if (sells.repliesTo) {
          const own = treaty(storeRouter, { headers });
          const [store] = (await own.stores.get()).data ?? [];
          expectDefined(store);
          const { error } = await own
            .stores({ storeId: store.id })
            .patch(
              { contactEmail: sells.repliesTo },
              { headers: { "x-version": store.version } },
            );
          expect(error).toBeNull();
        }
        const order = await createMerchantOrder(testDb, {
          organizationId,
          userId: await createTestUser(testDb),
          variantId,
        });
        await payOrder(order);
        const [sent] = confirmationsOf(order.id);
        expectDefined(sent);
        return sent;
      };

      const own = "bonjour@boutique.example";
      const store = await confirmation({ by: "BUSINESS", repliesTo: own });
      expect(store.reply_to).toBe(own);
      const fallback = await confirmation({ by: "BUSINESS" });
      expect(fallback.reply_to).toBe("ventes#uk+a@boutique.example");
      expect(fallback.html).toContain(
        "mailto:ventes%23uk%2Ba@boutique.example",
      );
      const nobody = [
        await confirmation({}),
        await confirmation({ by: "DEMO" }),
      ];
      for (const { html, reply_to } of nobody) {
        expect(reply_to).toBeUndefined();
        expect(html).not.toContain("mailto:");
      }
    },
  );

  test.serial(
    "tells a customer once their order is ready to collect when the email failed, and never once collected",
    async () => {
      const shop = await openPickup();
      const pepper = await shop.stockAt({ near: 3 });
      const readyUnheard = async () => {
        const order = await shop.collectPaid([
          { variantId: pepper.id, quantity: 1 },
        ]);
        const [parcel] = order.fulfillments;
        expectDefined(parcel);
        unreachable.add(order.customer.email);
        const { data } = await advance(order, parcel.id, {
          status: "PREPARED",
        });
        unreachable.delete(order.customer.email);
        expect(data?.fulfillments).toMatchObject([{ notEmailed: true }]);
        return { order, parcel };
      };
      const readyEmails = (parcelId: string) =>
        sentEmails.filter(
          ({ key }) => key === `${deployment}/order-ready/${parcelId}`,
        );
      const waiting = await readyUnheard();
      const resent = await readyUnheard();
      const collected = await readyUnheard();
      await advance(collected.order, collected.parcel.id, {
        status: "DELIVERED",
      });
      const { data } = await orders({ id: resent.order.id }).emails.post();
      expect(data?.fulfillments).toMatchObject([{ notEmailed: false }]);
      await Promise.all([sweepOrders(), sweepOrders()]);
      await sweepOrders();
      expect(readyEmails(waiting.parcel.id)).toHaveLength(1);
      expect(readyEmails(resent.parcel.id)).toHaveLength(1);
      expect(readyEmails(collected.parcel.id)).toEqual([]);
      expect((await read(collected.order.id)).fulfillments).toMatchObject([
        { notEmailed: false },
      ]);
    },
  );

  test.serial(
    "counts an email Resend already took with another content as sent",
    async () => {
      const order = await placed();
      await payOrder(order);
      expect(confirmationsOf(order.id)).toHaveLength(1);
      await setOrder(order.id, {
        confirmedEmailAt: null,
        paidAt: ago(1),
        shippingAmount: 501,
      });
      await sweepOrders();
      expect(confirmationsOf(order.id)).toHaveLength(1);
      await setOrder(order.id, { paidAt: ago(30) });
      expect((await read(order.id)).notEmailed).toBe(false);
    },
  );

  test.serial(
    "confirms no order refunded or cancelled before its email",
    async () => {
      const [refunded, cancelled, refundedUnheard] = await Promise.all([
        placed(),
        placed(),
        placed(),
      ]);
      const buyers = [refunded, cancelled, refundedUnheard];
      await payUnsent(refunded);
      await setOrder(refunded.id, { paidAt: ago(1) });
      expect((await refundEvent(refunded, `pi_${refunded.id}`)).status).toBe(
        200,
      );
      await sessionEvent("checkout.session.expired", cancelled);
      stripe.refunds.set(`pi_${refundedUnheard.id}`, [
        { amount: refundedUnheard.totalAmount, status: "succeeded" },
      ]);
      await paidUnheard(refundedUnheard);
      await sweepOrders();
      const states = await Promise.all(buyers.map(({ id }) => read(id)));
      expect(states.map(({ status }) => status)).toEqual([
        "REFUNDED",
        "CANCELLED",
        "REFUNDED",
      ]);
      expect(buyers.flatMap(({ id }) => confirmationsOf(id))).toEqual([]);
      await expectNoDrift(testDb);
    },
  );

  test.serial(
    "sends no confirmation before the refunds of its payment are read",
    async () => {
      const [unread, lost] = await Promise.all([placed(), placed()]);
      const refund = ({ id, totalAmount }: typeof unread) =>
        stripe.refunds.set(`pi_${id}`, [
          { amount: totalAmount, status: "succeeded" },
        ]);

      stripe.unreadable.add(`pi_${unread.id}`);
      const told = await sessionEvent("checkout.session.completed", unread);
      expect(told.status).toBe(500);
      expect((await read(unread.id)).status).toBe("PAID");
      expect(confirmationsOf(unread.id)).toEqual([]);
      stripe.unreadable.delete(`pi_${unread.id}`);

      await payUnsent(lost);
      refund(lost);

      await setOrder(unread.id, { paidAt: ago(1) });
      await setOrder(lost.id, { paidAt: ago(1) });
      await sweepOrders();
      expect(confirmationsOf(unread.id)).toHaveLength(1);
      expect(confirmationsOf(lost.id)).toEqual([]);
      expect((await read(lost.id)).status).toBe("REFUNDED");
      await expectNoDrift(testDb);
    },
  );

  test.serial(
    "answers Stripe with an error until the confirmation left, then sends no other",
    async () => {
      const order = await placed();
      await payUnsent(order);
      expect((await read(order.id)).status).toBe("PAID");
      await payOrder(order);
      await payOrder(order);
      expect(confirmationsOf(order.id)).toHaveLength(1);
      const old = await placed();
      await payUnsent(old);
      await setOrder(old.id, { paidAt: ago(24) });
      await payOrder(old);
      expect(confirmationsOf(old.id)).toEqual([]);
    },
  );

  test.serial(
    "sends what is missing again when the merchant asks, whatever its age",
    async () => {
      const order = await placed();
      const { buyerEmail, fulfillmentId, id } = order;
      await payUnsent(order);
      await advance({ id }, fulfillmentId, { status: "PREPARED" });
      unreachable.add(buyerEmail);
      await advance({ id }, fulfillmentId, SHIPPED);
      await setOrder(id, { paidAt: ago(30) });
      const refused = await orders({ id }).emails.post();
      expect(refused.error).toMatchObject({
        status: 503,
        value: { code: "ORDER_EMAIL_NOT_SENT" },
      });
      unreachable.delete(buyerEmail);
      const { cookie: stranger } = await foreignProduct();
      const foreign = await treaty(ordersRouter, {
        headers: { cookie: stranger },
      })
        .orders({ id })
        .emails.post();
      expect(foreign.error?.status).toBe(404);
      expect(confirmationsOf(id)).toEqual([]);
      for (const _ of [1, 2]) {
        // biome-ignore lint/performance/noAwaitInLoops: the second call follows the first
        const { data } = await orders({ id }).emails.post();
        expect(data).toMatchObject({
          notEmailed: false,
          fulfillments: [{ notEmailed: false }],
        });
      }
      expect(confirmationsOf(id)).toHaveLength(1);
      expect(shipmentsOf(fulfillmentId)).toHaveLength(1);
    },
  );

  test.serial(
    "settles the order of a customer back from Stripe, without login or webhook",
    async () => {
      const shop = await openShop();
      const back = (storeId: string, sessionId: string) =>
        treaty(cartRouter)
          .stores({ storeId })
          .checkout.return.post({ sessionId });
      const pepper = await shop.stockAt({ near: 3 });
      const order = await shop.place(
        [{ variantId: pepper.id, quantity: 1 }],
        false,
      );
      const session = await sessionOf(testDb, order.id);
      expect((await back(shop.store.id, session)).data).toEqual({
        orderId: order.id,
        orderNumber: order.number,
        status: "PENDING",
        deliveryMethod: "HOME",
        pickupAt: null,
        timeZone: null,
      });
      stripe.unreadable.add(session);
      expect((await back(shop.store.id, session)).data).toEqual({
        orderId: order.id,
        orderNumber: order.number,
        status: "PENDING",
        deliveryMethod: "HOME",
        pickupAt: null,
        timeZone: null,
      });
      stripe.unreadable.delete(session);
      stripe.statuses.set(session, "complete");
      stripe.amounts.set(session, order.totalAmount);
      stripe.paymentIntents.set(session, `pi_${order.id}`);
      const other = await openShop();
      for (const [storeId, sessionId] of [
        [other.store.id, session],
        [shop.store.id, "cs_unknown"],
      ] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: each refusal comes before the payment is read
        expect((await back(storeId, sessionId)).error?.status).toBe(404);
      }
      expect((await read(order.id)).status).toBe("PENDING");
      const mail = Promise.withResolvers<void>();
      slow.set(order.customer.email, mail.promise);
      const twice = await Promise.all([
        back(shop.store.id, session),
        back(shop.store.id, session),
      ]);
      expect(confirmationsOf(order.id)).toEqual([]);
      mail.resolve();
      slow.delete(order.customer.email);
      expect(twice.map(({ data }) => data)).toEqual([
        {
          orderId: order.id,
          orderNumber: order.number,
          status: "PAID",
          deliveryMethod: "HOME",
          pickupAt: null,
          timeZone: null,
        },
        {
          orderId: order.id,
          orderNumber: order.number,
          status: "PAID",
          deliveryMethod: "HOME",
          pickupAt: null,
          timeZone: null,
        },
      ]);
      await payOrder(order);
      expect(confirmationsOf(order.id)).toHaveLength(1);
      await expectNoDrift(testDb);
    },
  );

  test.serial(
    "gives an email up after 23 hours and says so on the order",
    async () => {
      const order = await placed("PAID");
      await setOrder(order.id, { paidAt: ago(24) });
      await sweepOrders();
      expect(confirmationsOf(order.id)).toEqual([]);
      expect(await read(order.id)).toMatchObject({
        notEmailed: true,
        customer: { email: order.buyerEmail },
        fulfillments: [{ notEmailed: false }],
      });
    },
  );

  test.serial(
    "sends no confirmation once its 23 hours end during the sweep",
    async () => {
      const order = await placed();
      await payUnsent(order);
      await setOrder(order.id, { paidAt: ago(1) });
      stripe.afterListRefunds.set(`pi_${order.id}`, () =>
        setOrder(order.id, { paidAt: ago(24) }),
      );
      await sweepOrders();
      expect(confirmationsOf(order.id)).toEqual([]);
      expect((await read(order.id)).notEmailed).toBe(true);
    },
  );

  test.serial(
    "sends no confirmation once the account that holds its refunds is disconnected",
    async () => {
      const merchant = await foreignProduct();
      const order = await createMerchantOrder(testDb, {
        organizationId: merchant.organizationId,
        userId: await createTestUser(testDb),
        variantId: merchant.variantId,
      });
      await payUnsent(order);
      stripe.refunds.set(`pi_${order.id}`, [
        { amount: order.totalAmount, status: "succeeded" },
      ]);
      await setOrder(order.id, { paidAt: ago(1) });
      await testDb.db
        .update(paymentAccountTable)
        .set({ status: "DISCONNECTED" })
        .where(eq(paymentAccountTable.id, order.paymentAccountId));
      await sweepOrders();
      expect(confirmationsOf(order.id)).toEqual([]);
    },
  );

  test.serial(
    "sends the email of a shipped parcel again, once, then gives it up",
    async () => {
      const [order, late] = await Promise.all([placed("PAID"), placed("PAID")]);
      const ship = async ({ id, fulfillmentId, buyerEmail }: typeof order) => {
        unreachable.add(buyerEmail);
        await advance({ id }, fulfillmentId, { status: "PREPARED" });
        const { data, error } = await advance({ id }, fulfillmentId, SHIPPED);
        expect(error).toBeNull();
        expect(data?.fulfillments).toMatchObject([{ notEmailed: true }]);
        unreachable.delete(buyerEmail);
        expect(shipmentsOf(fulfillmentId)).toEqual([]);
      };
      const shippedAt = (id: string, at: Date) =>
        testDb.db
          .update(fulfillmentTable)
          .set({ shippedAt: at })
          .where(eq(fulfillmentTable.id, id));
      await ship(order);
      await ship(late);
      await shippedAt(order.fulfillmentId, ago(1));
      await shippedAt(late.fulfillmentId, ago(24));
      await sweepOrders();
      await sweepOrders();
      const [sent, ...more] = shipmentsOf(order.fulfillmentId);
      expect(more).toEqual([]);
      expect(sent?.html).toContain(SHIPPED.trackingNumber);
      expect(shipmentsOf(late.fulfillmentId)).toEqual([]);
      expect((await read(order.id)).fulfillments).toMatchObject([
        { notEmailed: false },
      ]);
      expect((await read(late.id)).fulfillments).toMatchObject([
        { notEmailed: true },
      ]);
    },
  );

  test.serial(
    "an email marked as sent while a refund is read only makes it read again",
    async () => {
      const order = await placed();
      await payUnsent(order);
      await setOrder(order.id, { paidAt: ago(1) });
      const paymentIntentId = `pi_${order.id}`;
      stripe.refunds.set(paymentIntentId, [
        { amount: 100, status: "succeeded" },
      ]);
      stripe.afterListRefunds.set(paymentIntentId, sweepOrders);
      stripe.movedPayments.set(`acct_test_${testDb.shopOrganizationId}`, [
        paymentIntentId,
      ]);
      await rereadPayments();
      expect(confirmationsOf(order.id)).toHaveLength(1);
      expect(await read(order.id)).toMatchObject({
        status: "PAID",
        refundedAmount: 100,
      });
    },
  );

  test.serial(
    "reads the refunds of the last days again, whatever fails for another merchant or payment",
    async () => {
      const [down, disconnected] = await Promise.all([
        createMember(testDb),
        createMember(testDb),
      ]);
      await testDb.db.insert(paymentAccountTable).values(
        [down, disconnected].map(({ organizationId }, index) => ({
          id: Bun.randomUUIDv7(),
          organizationId,
          stripeAccountId: `acct_test_${organizationId}`,
          status: index ? ("DISCONNECTED" as const) : ("ACTIVE" as const),
        })),
      );
      stripe.unreadable.add(`acct_test_${down.organizationId}`);
      const order = await placed();
      await payOrder(order);
      const broken = `pi_${crypto.randomUUID()}`;
      stripe.refunds.set(`pi_${order.id}`, [
        { amount: order.totalAmount, status: "succeeded" },
      ]);
      stripe.movedPayments.set(`acct_test_${testDb.shopOrganizationId}`, [
        broken,
        `pi_${order.id}`,
      ]);
      stripe.listEvents.mockClear();
      await rereadPayments();
      expect(await read(order.id)).toMatchObject({
        status: "REFUNDED",
        refundedAmount: order.totalAmount,
      });
      const accounts = stripe.listEvents.mock.calls.map(
        ([, options]) => options?.stripeAccount,
      );
      const [asked] = stripe.listEvents.mock.calls.at(-1) ?? [];
      expect(asked?.types).toEqual([
        "charge.dispute.closed",
        "charge.dispute.created",
        "charge.dispute.updated",
        "refund.created",
        "refund.failed",
        "refund.updated",
      ]);
      expect(asked?.created).toEqual({
        gte: expect.closeTo((Date.now() - 720 * HOUR) / 1000, -2),
      });
      expect(accounts).toContain(`acct_test_${down.organizationId}`);
      expect(accounts).not.toContain(
        `acct_test_${disconnected.organizationId}`,
      );
      await expectNoDrift(testDb);
    },
  );

  test.serial(
    "reads the refunds of a replaced account Stripe rejected, even when the new one fails",
    async () => {
      const merchant = await foreignProduct();
      const order = await createMerchantOrder(testDb, {
        organizationId: merchant.organizationId,
        userId: await createTestUser(testDb),
        variantId: merchant.variantId,
      });
      await payOrder(order);
      const current = `acct_test_new_${merchant.organizationId}`;
      await testDb.db
        .update(paymentAccountTable)
        .set({ status: "REJECTED", replacedAt: new Date() })
        .where(eq(paymentAccountTable.id, order.paymentAccountId));
      await testDb.db.insert(paymentAccountTable).values({
        id: Bun.randomUUIDv7(),
        organizationId: merchant.organizationId,
        stripeAccountId: current,
        status: "ACTIVE",
      });
      stripe.unreadable.add(current);
      stripe.refunds.set(`pi_${order.id}`, [
        { amount: order.totalAmount, status: "succeeded" },
      ]);
      stripe.movedPayments.set(await stripeAccountOf(testDb, order.id), [
        `pi_${order.id}`,
      ]);
      await rereadPayments();
      const { data } = await treaty(ordersRouter, {
        headers: { cookie: merchant.cookie },
      })
        .orders({ id: order.id })
        .get();
      expect(data).toMatchObject({
        status: "REFUNDED",
        refundedAmount: order.totalAmount,
      });
    },
  );
});
