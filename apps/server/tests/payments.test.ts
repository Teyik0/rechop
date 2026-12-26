import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { env } from "@rechop/server/lib/env";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { categoryRouter } from "@rechop/server/modules/categories";
import { legalRouter } from "@rechop/server/modules/legal";
import { DEMO_SIREN } from "@rechop/server/modules/legal/constants";
import { ordersRouter } from "@rechop/server/modules/orders";
import { paymentRouter } from "@rechop/server/modules/payments";
import { productsRouter } from "@rechop/server/modules/products";
import { subscriptionRouter } from "@rechop/server/modules/subscriptions";
import { eq, sql } from "drizzle-orm";

import {
  customerTable,
  inventoryTable,
  orderTable,
  paymentAccountTable,
  sellerTable,
} from "../drizzle/schema";
import { testDb } from "./setup";
import {
  business,
  createMember,
  createMerchantOrder,
  createSession,
  createShop,
  createShopper,
  createTestOrder,
  createTestUser,
  createTestVariant,
  delivery,
  enableTwoFactor,
  expectDefined,
  expectNoDrift,
  expectSingle,
  file,
  LOCALE,
  meetAtStripe,
  mockStripe,
  mockUtapi,
  named,
  openPayments,
  ownStock,
  paidSession,
  payOrder,
  publishTexts,
  race,
  randomLowerString,
  runBlocked,
  sendBillingEvent,
  sendStripeEvent,
  sessionOf,
  stockOf,
  stripeAccountOf,
  translated,
  waitFor,
} from "./utils/helper";
import { serveDomains } from "./utils/stores";

await mockUtapi();
const image = `${import.meta.dir}/public/cumin.webp`;
const query = { query: { locale: LOCALE } };

const MORE_THAN_THE_POOL = 25;

const merchant = async () => {
  const { cookie, organizationId } = await createMember(testDb);
  return {
    cookie,
    organizationId,
    payments: treaty(paymentRouter, { headers: { cookie } }),
  };
};

const merchantProduct = async (cookie: string, quantity = 1) => {
  const headers = { headers: { cookie } };
  const shop = await createShop(cookie);
  const { data: category, error: refused } = await treaty(
    categoryRouter,
    headers,
  ).categories.post({
    translations: named(`épices ${randomLowerString(8)}`),
    file: file(image),
  });
  expect(refused).toBeNull();
  expectDefined(category);
  const name = `cumin ${randomLowerString(8)}`;
  const { data, error } = await treaty(productsRouter, headers).products.post({
    translations: translated(name),
    status: "PUBLISHED",
    categoryId: category.id,
    ...ownStock([
      {
        prices: [{ storeId: shop.id, amount: 500 }],
        sku: crypto.randomUUID(),
        inventory: { quantity },
        attributeValueIds: [],
      },
    ]),
    images: [{ position: 0, file: file(image) }],
  });
  expect(error).toBeNull();
  expectSingle(data);
  const [variant] = data.variants;
  expectDefined(variant);
  const host = `${shop.handle}.example.com`;
  await serveDomains(testDb, shop.id, { add: [host] });
  return { shop, origin: originOf(host), variantId: variant.id, name };
};

const joinTeam = async (organizationId: string, role: "owner" | "member") => {
  const { auth } = await import("@rechop/server/plugins/auth.plugin");
  const { userId, cookie } = await createSession(testDb, "customer");
  await auth.api.addMember({ body: { userId, organizationId, role } });
  await enableTwoFactor(testDb, userId);
  await auth.api.setActiveOrganization({
    body: { organizationId },
    headers: new Headers({ cookie }),
  });
  return treaty(paymentRouter, { headers: { cookie } });
};

const accountRow = async (organizationId: string) =>
  await testDb.db.query.paymentAccount.findFirst({
    columns: { stripeAccountId: true, status: true },
    where: { organizationId, replacedAt: { isNull: true } },
  });

const disconnect = async (stripeAccount: string) => {
  const { status } = await sendStripeEvent({
    type: "account.application.deauthorized",
    account: stripeAccount,
    object: { object: "application", id: "ca_rechop" },
  });
  expect(status).toBe(200);
};

describe.concurrent("Payment account", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  test("is opened by an owner, in the country given, then onboarded on Stripe", async () => {
    const { organizationId, payments } = await merchant();
    const none = await payments["payment-account"].get();
    expect(none.error?.value).toMatchObject({
      code: "PAYMENT_ACCOUNT_NOT_FOUND",
    });
    const missing = await payments["payment-account"].link.post({});
    expect(missing.status).toBe(422);
    expect(missing.error?.value).toMatchObject({ code: "COUNTRY_REQUIRED" });

    const { data, error } = await payments["payment-account"].link.post({
      country: "FR",
    });
    expect(error).toBeNull();
    const opened = await accountRow(organizationId);
    expectDefined(opened);
    expect(data).toEqual({
      url: `https://connect.stripe.com/account_onboarding/${opened.stripeAccountId}`,
    });
    expect(stripe.openAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        dashboard: "full",
        identity: { country: "fr" },
        defaults: {
          responsibilities: {
            fees_collector: "stripe",
            losses_collector: "stripe",
          },
        },
        metadata: { organizationId },
      }),
      {
        idempotencyKey: expect.stringContaining(
          `payment-account:${(await import("@rechop/server/lib/env")).deployment}:`,
        ),
        maxNetworkRetries: 5,
      },
    );
    const toComplete = {
      status: "ACTION_REQUIRED",
      dueBy: new Date("2027-01-31T00:00:00.000Z"),
    } as const;
    expect((await payments["payment-account"].get()).data).toEqual(toComplete);
    expect(
      (await payments["payment-account"].get({ query: { refresh: true } }))
        .data,
    ).toEqual(toComplete);

    stripe.cardPayments.set(opened.stripeAccountId, "active");
    const updated = await sendStripeEvent({
      type: "account.updated",
      account: opened.stripeAccountId,
      object: { object: "account", id: opened.stripeAccountId },
    });
    expect(updated.status).toBe(200);
    expect(await accountRow(organizationId)).toMatchObject({
      status: "ACTIVE",
    });
    expect((await payments["payment-account"].get()).data).toEqual({
      status: "ACTIVE",
      dueBy: null,
    });
    expect((await payments["payment-account"].link.post({})).data).toEqual({
      url: `https://connect.stripe.com/account_dashboard/${opened.stripeAccountId}`,
    });
  });

  test("a refused country is named, and another one then opens the account", async () => {
    const { organizationId, payments } = await merchant();
    const refused = await payments["payment-account"].link.post({
      country: "KP",
    });
    expect(refused.error?.status).toBe(422);
    expect(refused.error?.value).toMatchObject({
      code: "COUNTRY_NOT_SUPPORTED",
    });
    expect(await accountRow(organizationId)).toBeUndefined();
    const { error } = await payments["payment-account"].link.post({
      country: "FR",
    });
    expect(error).toBeNull();
    expect(await accountRow(organizationId)).toBeDefined();
  });

  test("a Stripe that does not answer is a 503, which keeps its code through Cloudflare, and opens nothing", async () => {
    const { organizationId, payments } = await merchant();
    stripe.downFor.add(organizationId);
    const { error } = await payments["payment-account"].link.post({
      country: "FR",
    });
    expect(error).toMatchObject({
      status: 503,
      value: { code: "STRIPE_ACCOUNT_UNAVAILABLE" },
    });
    expect(await accountRow(organizationId)).toBeUndefined();
  });

  test("a slow Stripe holds no connection: another merchant is served while its reads hang", async () => {
    const [slow, other] = await Promise.all([merchant(), merchant()]);
    const [slowAccount] = await Promise.all([
      openPayments(testDb, slow),
      openPayments(testDb, other),
    ]);
    const reads = stripe.readAccount.mock.calls.length;
    expect((await slow.payments["payment-account"].get()).data).toMatchObject({
      status: "ACTIVE",
    });
    expect(
      stripe.readAccount.mock.calls
        .slice(reads)
        .filter(([id]) => id === slowAccount),
    ).toEqual([]);

    const hung = Promise.withResolvers<void>();
    const allReading = Promise.withResolvers<void>();
    let reading = 0;
    stripe.afterReadAccount.set(slowAccount, () => {
      reading += 1;
      if (reading === MORE_THAN_THE_POOL) {
        allReading.resolve();
      }
      return hung.promise;
    });
    const refreshes = Array.from({ length: MORE_THAN_THE_POOL }, () =>
      slow.payments["payment-account"].get({ query: { refresh: true } }),
    );
    await allReading.promise;
    const { data } = await other.payments["payment-account"].get({
      query: { refresh: true },
    });
    expect(data).toMatchObject({ status: "ACTIVE" });
    hung.resolve();
    for (const { error } of await Promise.all(refreshes)) {
      expect(error).toBeNull();
    }
  });

  test("a state read earlier never overwrites one read later", async () => {
    const owner = await merchant();
    const stripeAccount = await openPayments(testDb, owner);
    stripe.cardPayments.set(stripeAccount, "pending");
    const held = Promise.withResolvers<void>();
    const arrived = Promise.withResolvers<void>();
    stripe.afterReadAccount.set(stripeAccount, () => {
      stripe.afterReadAccount.delete(stripeAccount);
      arrived.resolve();
      return held.promise;
    });
    const early = owner.payments["payment-account"].get({
      query: { refresh: true },
    });
    await arrived.promise;
    stripe.cardPayments.set(stripeAccount, "rejected");
    const late = await owner.payments["payment-account"].get({
      query: { refresh: true },
    });
    expect(late.data).toMatchObject({ status: "REJECTED" });
    held.resolve();
    expect((await early).data).toMatchObject({ status: "REJECTED" });
    expect(await accountRow(owner.organizationId)).toMatchObject({
      status: "REJECTED",
    });
  });

  test("a state read later still wins when the earlier one is written first", async () => {
    const owner = await merchant();
    const stripeAccount = await openPayments(testDb, owner);
    const refresh = async (cardPayments: "pending" | "rejected") => {
      const held = Promise.withResolvers<void>();
      const arrived = Promise.withResolvers<void>();
      stripe.cardPayments.set(stripeAccount, cardPayments);
      stripe.afterReadAccount.set(stripeAccount, () => {
        stripe.afterReadAccount.delete(stripeAccount);
        arrived.resolve();
        return held.promise;
      });
      const reply = Promise.resolve(
        owner.payments["payment-account"].get({ query: { refresh: true } }),
      );
      await arrived.promise;
      return { reply, release: held.resolve };
    };
    const early = await refresh("pending");
    const late = await refresh("rejected");
    early.release();
    expect((await early.reply).data).toMatchObject({
      status: "ACTION_REQUIRED",
    });
    late.release();
    expect((await late.reply).data).toMatchObject({ status: "REJECTED" });
  });

  test("refuses a member who is not an owner", async () => {
    const { organizationId } = await merchant();
    const member = await joinTeam(organizationId, "member");
    const refused = await member["payment-account"].link.post({
      country: "FR",
    });
    expect(refused.status).toBe(403);
    expect(refused.error?.value).toMatchObject({
      code: "PAYMENT_ACCOUNT_OWNER_REQUIRED",
    });
    expect(await accountRow(organizationId)).toBeUndefined();
  });

  test("gives two owners opening it together one account", async () => {
    const { organizationId, payments } = await merchant();
    const second = await joinTeam(organizationId, "owner");
    const both = await Promise.all([
      payments["payment-account"].link.post({ country: "FR" }),
      second["payment-account"].link.post({ country: "FR" }),
    ]);
    for (const { error } of both) {
      expect(error).toBeNull();
    }
    expect(
      await testDb.db.query.paymentAccount.findMany({
        where: { organizationId },
      }),
    ).toHaveLength(1);
  });

  test("a store whose merchant cannot take payments refuses checkout, before any session or reservation", async () => {
    const { cookie, payments } = await merchant();
    const { shop, origin, variantId } = await merchantProduct(cookie);
    const shopper = await createShopper(testDb);
    const buyer = await shopper.shopAt(origin, shop.id);
    const refuse = async () => {
      const { error } = await buyer.order({
        items: [{ variantId, quantity: 1 }],
        delivery,
      });
      expect(error?.status).toBe(409);
      expect(error?.value).toMatchObject({ code: "PAYMENTS_NOT_READY" });
    };
    await refuse();
    await payments["payment-account"].link.post({ country: "FR" });
    await refuse();
    expect(
      await testDb.db.query.order.findMany({ where: { storeId: shop.id } }),
    ).toEqual([]);
    expect(await stockOf(testDb, variantId)).toBe(1);
  });

  test("a store refuses checkout until its merchant says who sells and publishes its terms, charging VAT or not", async () => {
    const { cookie, organizationId } = await merchant();
    const { shop, origin, variantId } = await merchantProduct(cookie);
    const { seller } = treaty(legalRouter, { headers: { cookie } });
    await openPayments(testDb, { cookie, organizationId }, null);
    const shopper = await createShopper(testDb);
    const buyer = await shopper.shopAt(origin, shop.id);
    const order = async () =>
      await buyer.order({
        items: [{ variantId, quantity: 1 }],
        delivery,
      });
    expect((await order()).error).toMatchObject({
      status: 409,
      value: {
        code: "STORE_NOT_READY",
        missing: ["SELLER", "TERMS", "PRIVACY"],
      },
    });

    await publishTexts(cookie);
    await seller.put(
      { ...business, vatExempt: false, vatNumber: `FR44${business.siren}` },
      { headers: { "x-version": 0 } },
    );
    const charged = await order();
    expect(charged.error).toBeNull();
    expectDefined(charged.data);
    const { totalAmount } = charged.data.order;
    const netAmount = Math.round(totalAmount / 1.2);
    const withVat = {
      taxScheme: "DOMESTIC" as const,
      taxAmount: totalAmount - netAmount,
    };
    expect(charged.data.order).toMatchObject({
      ...withVat,
      taxes: [{ taxRate: 2000, netAmount, taxAmount: withVat.taxAmount }],
    });

    await seller.put(business, { headers: { "x-version": 1 } });
    const exempt = await order();
    expect(exempt.error).toBeNull();
    expect(exempt.data?.order).toMatchObject({
      taxScheme: "FRANCHISE",
      taxAmount: 0,
      taxes: [],
      totalAmount,
    });
    expect(
      await testDb.db.query.order.findFirst({
        where: { id: charged.data.order.id },
      }),
    ).toMatchObject(withVat);

    await testDb.db.insert(sellerTable).values({
      ...business,
      id: Bun.randomUUIDv7(),
      organizationId,
      version: 3,
      vatExempt: false,
      vatNumber: `FR44${business.siren}`,
      address: { ...business.address, postalCode: "97400" },
    });
    expect((await order()).error).toMatchObject({
      status: 409,
      value: { code: "STORE_NOT_READY", missing: ["SELLER"] },
    });
  });

  test.serial(
    "the invented business of the demo cannot sell once payments are real",
    async () => {
      const { cookie, organizationId } = await merchant();
      const { shop, origin, variantId } = await merchantProduct(cookie);
      await openPayments(testDb, { cookie, organizationId });
      await testDb.db
        .update(sellerTable)
        .set({ siren: DEMO_SIREN })
        .where(eq(sellerTable.organizationId, organizationId));
      const shopper = await createShopper(testDb);
      const buyer = await shopper.shopAt(origin, shop.id);
      const order = async () =>
        await buyer.order({
          items: [{ variantId, quantity: 1 }],
          delivery,
        });
      const testKey = env.STRIPE_SECRET_KEY;
      env.STRIPE_SECRET_KEY = "sk_live_dummy";
      try {
        expect((await order()).error).toMatchObject({
          status: 409,
          value: { code: "STORE_NOT_READY", missing: ["SELLER"] },
        });
      } finally {
        env.STRIPE_SECRET_KEY = testKey;
      }
      expect((await order()).error).toBeNull();
    },
  );

  test("a store collects on its merchant's account, with Rechop's fee", async () => {
    const { cookie, organizationId } = await merchant();
    const { shop, origin, variantId } = await merchantProduct(cookie);
    const stripeAccount = await openPayments(testDb, {
      cookie,
      organizationId,
    });
    const shopper = await createShopper(testDb);
    const buyer = await shopper.shopAt(origin, shop.id);
    const { data, error } = await buyer.order({
      items: [{ variantId, quantity: 1 }],
      delivery,
    });
    expect(error).toBeNull();
    expectDefined(data);
    const { order } = data;
    const fee = Math.round(order.totalAmount * 0.02);
    const sessionId = await sessionOf(testDb, order.id);
    expect(stripe.sessionAccounts.get(sessionId)).toBe(stripeAccount);
    const call = stripe.create.mock.calls.find(
      ([params]) => params?.metadata?.orderId === order.id,
    );
    expectDefined(call);
    expect(call[0]?.payment_intent_data).toMatchObject({
      application_fee_amount: fee,
      metadata: { orderId: order.id },
    });
    expect(call[1]).toEqual({
      stripeAccount,
      idempotencyKey: `checkout:${order.id}`,
    });

    await payOrder(order);
    const admin = treaty(ordersRouter, { headers: { cookie } });
    const { data: paid } = await admin.orders({ id: order.id }).get();
    expect(paid).toMatchObject({ status: "PAID", applicationFeeAmount: fee });
    const { data: refunded } = await admin
      .orders({ id: order.id })
      .status.patch({ status: "REFUNDED" });
    expect(refunded).toMatchObject({
      status: "REFUNDED",
      applicationFeeAmount: fee,
    });
    expect(stripe.refund).toHaveBeenCalledWith(
      { payment_intent: `pi_${order.id}` },
      { stripeAccount },
    );
  });

  test("the fee follows the plan at checkout, and Max pays none", async () => {
    const owner = await merchant();
    const { shop, origin, variantId } = await merchantProduct(owner.cookie, 3);
    await openPayments(testDb, owner);
    const { subscription } = treaty(subscriptionRouter, {
      headers: { cookie: owner.cookie },
    });
    expect((await subscription.link.post({ plan: "PRO" })).error).toBeNull();
    const row = await testDb.db.query.subscription.findFirst({
      where: { organizationId: owner.organizationId },
    });
    expectDefined(row);
    const shopper = await createShopper(testDb);
    const buyer = await shopper.shopAt(origin, shop.id);
    const orderOn = async (plan: "PRO" | "MAX") => {
      stripe.billing.subscribe(row.stripeCustomerId, plan);
      const event = await sendBillingEvent("customer.subscription.updated", {
        customer: row.stripeCustomerId,
      });
      expect(event.status).toBe(200);
      const { data, error } = await buyer.order({
        items: [{ variantId, quantity: 1 }],
        delivery,
      });
      expect(error).toBeNull();
      expectDefined(data);
      const call = stripe.create.mock.calls.find(
        ([params]) => params?.metadata?.orderId === data.order.id,
      );
      expectDefined(call);
      await payOrder(data.order);
      return {
        ...data.order,
        sent: call[0]?.payment_intent_data?.application_fee_amount,
      };
    };
    const feeOf = async (id: string) =>
      (
        await treaty(ordersRouter, { headers: { cookie: owner.cookie } })
          .orders({ id })
          .get()
      ).data?.applicationFeeAmount;

    const onPro = await orderOn("PRO");
    expect(onPro.sent).toBe(Math.round(onPro.totalAmount * 0.005));
    const onMax = await orderOn("MAX");
    expect(onMax.sent).toBeUndefined();
    expect(await feeOf(onMax.id)).toBe(0);
    expect(await feeOf(onPro.id)).toBe(onPro.sent);
  });

  test("a disconnected account cancels its unpaid orders and refuses refunds", async () => {
    const { cookie, organizationId } = await merchant();
    const { variantId } = await merchantProduct(cookie);
    const userId = await createTestUser(testDb);
    const pending = await createMerchantOrder(testDb, {
      organizationId,
      userId,
      variantId,
    });
    expect(await stockOf(testDb, variantId)).toBe(0);
    const stripeAccount = await stripeAccountOf(testDb, pending.id);
    const disconnected = await sendStripeEvent({
      type: "account.application.deauthorized",
      account: stripeAccount,
      object: { object: "application", id: "ca_rechop" },
    });
    expect(disconnected.status).toBe(200);
    expect(await accountRow(organizationId)).toMatchObject({
      status: "DISCONNECTED",
    });
    const order = await testDb.db.query.order.findFirst({
      columns: { status: true },
      where: { id: pending.id },
    });
    expect(order).toEqual({ status: "CANCELLED" });
    expect(await stockOf(testDb, variantId)).toBe(1);
    const session = await paidSession(pending);
    const paidLate = await sendStripeEvent({
      type: "checkout.session.completed",
      account: stripeAccount,
      object: session,
    });
    expect(paidLate.status).toBe(200);
    expect(
      stripe.refund.mock.calls.filter(
        ([params]) => params?.payment_intent === session.payment_intent,
      ),
    ).toEqual([]);
    expect(
      await testDb.db.query.order.findFirst({ where: { id: pending.id } }),
    ).toMatchObject({
      status: "CANCELLED",
      paidAt: expect.any(Date),
      stripePaymentIntentId: session.payment_intent,
      refundedAmount: 0,
    });

    stripe.cardPayments.set(stripeAccount, "active");
    await sendStripeEvent({
      type: "account.updated",
      account: stripeAccount,
      object: { object: "account", id: stripeAccount },
    });
    expect(await accountRow(organizationId)).toMatchObject({
      status: "DISCONNECTED",
    });
    const late = await createMerchantOrder(testDb, {
      organizationId,
      userId: await createTestUser(testDb),
      variantId,
    });
    expect(await stockOf(testDb, variantId)).toBe(0);
    const admin = treaty(ordersRouter, { headers: { cookie } });
    const { data: cancelled } = await admin
      .orders({ id: late.id })
      .status.patch({ status: "CANCELLED" });
    expect(cancelled).toMatchObject({ status: "CANCELLED" });
    expect(
      stripe.expire.mock.calls.filter(([id]) => id === late.stripeSessionId),
    ).toEqual([]);
    expect(await stockOf(testDb, variantId)).toBe(1);
  });

  test("an account disconnected while a checkout opens its Stripe page refuses that checkout", async () => {
    const { cookie, organizationId } = await merchant();
    const { shop, origin, variantId, name } = await merchantProduct(cookie);
    const stripeAccount = await openPayments(testDb, {
      cookie,
      organizationId,
    });
    const shopper = await createShopper(testDb);
    const buyer = await shopper.shopAt(origin, shop.id);
    stripe.beforeCreate.set(name, () => disconnect(stripeAccount));
    const { error } = await buyer.order({
      items: [{ variantId, quantity: 1 }],
      delivery,
    });
    expect(error?.status).toBe(409);
    expect(error?.value).toMatchObject({ code: "PAYMENTS_NOT_READY" });
    expect(
      await testDb.db.query.order.findMany({ where: { storeId: shop.id } }),
    ).toEqual([]);
    expect(await stockOf(testDb, variantId)).toBe(1);
  });

  test("an event sent from one merchant's account never touches another merchant's order", async () => {
    const [ours, theirs] = await Promise.all([merchant(), merchant()]);
    const { variantId } = await merchantProduct(ours.cookie);
    const order = await createMerchantOrder(testDb, {
      organizationId: ours.organizationId,
      userId: await createTestUser(testDb),
      variantId,
    });
    const { cookie: theirCookie, organizationId: theirId } = theirs;
    const theirAccount = await openPayments(testDb, {
      cookie: theirCookie,
      organizationId: theirId,
    });
    const { deployment } = await import("@rechop/server/lib/env");
    const replies = await Promise.all(
      ["checkout.session.completed", "checkout.session.expired"].map((type) =>
        sendStripeEvent({
          type,
          account: theirAccount,
          object: {
            mode: "payment",
            id: order.stripeSessionId,
            metadata: { orderId: order.id, deployment },
            payment_status: "paid",
            payment_intent: `pi_${order.id}`,
            amount_total: order.totalAmount,
          },
        }),
      ),
    );
    expect(replies.map(({ status }) => status)).toEqual([200, 200]);
    expect(
      await testDb.db.query.order.findFirst({
        columns: { status: true },
        where: { id: order.id },
      }),
    ).toEqual({ status: "PENDING" });
    expect(await stockOf(testDb, variantId)).toBe(0);
    await sendStripeEvent({
      type: "checkout.session.expired",
      account: await stripeAccountOf(testDb, order.id),
      object: {
        mode: "payment",
        id: order.stripeSessionId,
        metadata: { orderId: order.id, deployment },
      },
    });
  });
});

describe.concurrent("Replacing a payment account", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  const accountsOf = async (organizationId: string) =>
    await testDb.db.query.paymentAccount.findMany({
      columns: {
        id: true,
        replacedAt: true,
        status: true,
        stripeAccountId: true,
      },
      where: { organizationId },
      orderBy: { id: "asc" },
    });

  const updated = async (
    stripeAccount: string,
    cardPayments: "active" | "pending" | "rejected",
  ) => {
    stripe.cardPayments.set(stripeAccount, cardPayments);
    const { status } = await sendStripeEvent({
      type: "account.updated",
      account: stripeAccount,
      object: { object: "account", id: stripeAccount },
    });
    expect(status).toBe(200);
  };

  const replace = async ({
    organizationId,
    payments,
  }: Awaited<ReturnType<typeof merchant>>) => {
    const { error } = await payments["payment-account"].link.post({
      country: "BE",
    });
    expect(error).toBeNull();
    const account = await accountRow(organizationId);
    expectDefined(account);
    await updated(account.stripeAccountId, "active");
    return account.stripeAccountId;
  };

  const selling = async () => {
    const owner = await merchant();
    const { shop, origin, variantId, name } = await merchantProduct(
      owner.cookie,
    );
    const old = await openPayments(testDb, owner);
    const shopper = await createShopper(testDb);
    const buyer = await shopper.shopAt(origin, shop.id);
    const checkout = () =>
      buyer.order({ items: [{ variantId, quantity: 1 }], delivery });
    const order = async () => {
      const { data, error } = await checkout();
      expect(error).toBeNull();
      expectDefined(data);
      return data.order;
    };
    const admin = treaty(ordersRouter, { headers: { cookie: owner.cookie } });
    const read = async (id: string) => {
      const { data } = await admin.orders({ id }).get();
      expectDefined(data);
      return data;
    };
    return { admin, checkout, name, old, order, owner, read, variantId };
  };

  test("a disconnected account gives way to a new one, and the orders it was paid for stay on it", async () => {
    const { admin, old, order, owner, read } = await selling();
    const sold = await order();
    await payOrder(sold);
    await disconnect(old);
    const { link } = owner.payments["payment-account"];
    const [before] = await accountsOf(owner.organizationId);
    expectDefined(before);
    expect((await link.post({})).error).toMatchObject({
      status: 422,
      value: { code: "COUNTRY_REQUIRED" },
    });
    const { data } = await link.post({ country: "BE" });
    const [replaced, current, ...others] = await accountsOf(
      owner.organizationId,
    );
    expectDefined(current);
    expect(others).toEqual([]);
    expect(replaced).toEqual({
      id: before.id,
      replacedAt: expect.any(Date),
      status: "DISCONNECTED",
      stripeAccountId: old,
    });
    expect(current).toMatchObject({
      replacedAt: null,
      status: "ACTION_REQUIRED",
    });
    expect(current.stripeAccountId).not.toBe(old);
    expect(data).toEqual({
      url: `https://connect.stripe.com/account_onboarding/${current.stripeAccountId}`,
    });
    expect(stripe.openAccount).toHaveBeenCalledWith(
      expect.objectContaining({
        identity: { country: "be" },
        metadata: { organizationId: owner.organizationId },
      }),
      {
        idempotencyKey: expect.stringMatching(
          new RegExp(`:${before.id}$`, "u"),
        ),
        maxNetworkRetries: 5,
      },
    );
    expect((await link.post({ country: "FR" })).data).toEqual(data);
    expect(await accountsOf(owner.organizationId)).toHaveLength(2);

    await updated(current.stripeAccountId, "active");
    expect(await read(sold.id)).toMatchObject({
      status: "PAID",
      stripeAccountId: old,
    });
    const { error } = await admin
      .orders({ id: sold.id })
      .status.patch({ status: "REFUNDED" });
    expect(error).toMatchObject({
      status: 409,
      value: { code: "PAYMENT_ACCOUNT_DISCONNECTED" },
    });
    expect((await owner.payments["payment-account"].get()).data).toEqual({
      status: "ACTIVE",
      dueBy: null,
    });
  });

  test("a rejected account still refunds and settles its own orders, and never comes back", async () => {
    const { admin, old, order, owner, read } = await selling();
    const sold = await order();
    await payOrder(sold);
    await updated(old, "rejected");
    const current = await replace(owner);
    const rows = await accountsOf(owner.organizationId);

    await updated(old, "active");
    expect(await accountsOf(owner.organizationId)).toEqual(rows);

    stripe.refunds.set(`pi_${sold.id}`, [{ amount: 100, status: "succeeded" }]);
    const partial = await sendStripeEvent({
      type: "refund.created",
      account: old,
      object: { object: "refund", payment_intent: `pi_${sold.id}` },
    });
    expect(partial.status).toBe(200);
    expect(await read(sold.id)).toMatchObject({
      status: "PAID",
      refundedAmount: 100,
    });
    const { data } = await admin
      .orders({ id: sold.id })
      .status.patch({ status: "REFUNDED" });
    expect(data).toMatchObject({ status: "REFUNDED", stripeAccountId: old });
    expect(stripe.refund).toHaveBeenCalledWith(
      { payment_intent: `pi_${sold.id}` },
      { stripeAccount: old },
    );

    const next = await order();
    expect(await read(next.id)).toMatchObject({ stripeAccountId: current });
    expect(stripe.sessionAccounts.get(await sessionOf(testDb, next.id))).toBe(
      current,
    );
    await disconnect(old);
    expect(await accountsOf(owner.organizationId)).toMatchObject([
      { status: "DISCONNECTED", stripeAccountId: old },
      { replacedAt: null, status: "ACTIVE", stripeAccountId: current },
    ]);
    expect((await read(next.id)).status).toBe("PENDING");
  });

  test("a page left open on the old account can still be paid, on that account", async () => {
    const { old, order, owner, read } = await selling();
    const waiting = await order();
    await updated(old, "rejected");
    await replace(owner);
    expect((await read(waiting.id)).status).toBe("PENDING");
    await payOrder(waiting);
    expect(await read(waiting.id)).toMatchObject({
      status: "PAID",
      stripeAccountId: old,
    });
  });

  test("a new checkout closes the page left open on the old account, and its coupon there", async () => {
    const { old, order, owner, read } = await selling();
    const waiting = await order();
    const couponId = `co_${waiting.id}`;
    await testDb.db
      .update(orderTable)
      .set({ stripeCouponId: couponId })
      .where(eq(orderTable.id, waiting.id));
    await updated(old, "rejected");
    const current = await replace(owner);
    const next = await order();
    expect((await read(waiting.id)).status).toBe("CANCELLED");
    expect(stripe.expire).toHaveBeenCalledWith(
      await sessionOf(testDb, waiting.id),
      {},
      { stripeAccount: old },
    );
    expect(stripe.deleteCoupon).toHaveBeenCalledWith(
      couponId,
      {},
      { stripeAccount: old },
    );
    expect(await read(next.id)).toMatchObject({
      status: "PENDING",
      stripeAccountId: current,
    });
  });

  test("a checkout started on an account replaced meanwhile places nothing, and the next one uses the new account", async () => {
    const { checkout, name, old, order, owner, read, variantId } =
      await selling();
    let current = "";
    stripe.beforeCreate.set(name, async () => {
      stripe.beforeCreate.delete(name);
      await disconnect(old);
      current = await replace(owner);
    });
    expect((await checkout()).error).toMatchObject({
      status: 409,
      value: { code: "PAYMENTS_NOT_READY" },
    });
    expect(await stockOf(testDb, variantId)).toBe(1);
    const { id } = await order();
    expect((await read(id)).stripeAccountId).toBe(current);
  });

  test("two owners replacing it together, even from two countries, open one account", async () => {
    const owner = await merchant();
    const old = await openPayments(testDb, owner);
    const second = await joinTeam(owner.organizationId, "owner");
    await disconnect(old);
    const [account] = await accountsOf(owner.organizationId);
    expectDefined(account);
    const both = await race(
      testDb,
      paymentAccountTable,
      account.id,
      () => owner.payments["payment-account"].link.post({ country: "FR" }),
      () => second["payment-account"].link.post({ country: "BE" }),
    );
    const accounts = await accountsOf(owner.organizationId);
    expect(accounts).toMatchObject([
      { stripeAccountId: old, replacedAt: expect.any(Date) },
      { status: "ACTION_REQUIRED", replacedAt: null },
    ]);
    const url = `https://connect.stripe.com/account_onboarding/${accounts[1]?.stripeAccountId}`;
    expect(both.map(({ data }) => data)).toEqual([{ url }, { url }]);
  });

  test.each(["active", "pending"] as const)(
    "an account Stripe says is %s is never replaced, even when the last event said rejected",
    async (cardPayments) => {
      const owner = await merchant();
      const account = await openPayments(testDb, owner);
      await updated(account, "rejected");
      stripe.cardPayments.set(account, cardPayments);
      const opened = stripe.openAccount.mock.calls.length;
      const { error } = await owner.payments["payment-account"].link.post({
        country: "BE",
      });
      expect(error).toBeNull();
      expect(await accountsOf(owner.organizationId)).toMatchObject([
        { replacedAt: null, stripeAccountId: account },
      ]);
      expect(
        stripe.openAccount.mock.calls
          .slice(opened)
          .filter(
            ([params]) =>
              params?.metadata?.organizationId === owner.organizationId,
          ),
      ).toEqual([]);
    },
  );

  test("an account that Stripe makes active while the new one opens is kept", async () => {
    const owner = await merchant();
    const account = await openPayments(testDb, owner);
    await updated(account, "rejected");
    stripe.beforeOpenAccount.set(owner.organizationId, () =>
      updated(account, "active"),
    );
    const { data } = await owner.payments["payment-account"].link.post({
      country: "BE",
    });
    expect(data).toEqual({
      url: `https://connect.stripe.com/account_dashboard/${account}`,
    });
    expect(await accountsOf(owner.organizationId)).toMatchObject([
      { replacedAt: null, status: "ACTIVE", stripeAccountId: account },
    ]);
  });

  test("a rejected account that Stripe does not read again is not replaced", async () => {
    const owner = await merchant();
    const account = await openPayments(testDb, owner);
    await updated(account, "rejected");
    const rows = await accountsOf(owner.organizationId);
    stripe.afterReadAccount.set(account, () =>
      Promise.reject(new Error("Stripe is down")),
    );
    const { error } = await owner.payments["payment-account"].link.post({
      country: "BE",
    });
    expect(error).toMatchObject({
      status: 503,
      value: { code: "STRIPE_ACCOUNT_UNAVAILABLE" },
    });
    expect(await accountsOf(owner.organizationId)).toEqual(rows);
  });

  const closed = async () => {
    const shop = await selling();
    const waiting = await shop.order();
    await testDb.db
      .update(orderTable)
      .set({ stripeCouponId: `co_${waiting.id}` })
      .where(eq(orderTable.id, waiting.id));
    stripe.closedAccounts.add(shop.old);
    return { ...shop, waiting, session: await sessionOf(testDb, waiting.id) };
  };

  const expectNoCallFor = (session: string, orderId: string) => {
    for (const { mock } of [stripe.expire, stripe.deleteCoupon]) {
      const ids = mock.calls.map(([id]) => id);
      expect(ids).not.toContain(session);
      expect(ids).not.toContain(`co_${orderId}`);
    }
  };

  test.each(["its event", "the screen", "the replacement"] as const)(
    "an account found closed on Stripe through %s cancels its unpaid orders and gives their stock back",
    async (through) => {
      const { old, order, owner, read, session, variantId, waiting } =
        await closed();
      const account = owner.payments["payment-account"];
      if (through === "its event") {
        await updated(old, "pending");
      } else if (through === "the screen") {
        const { data } = await account.get({ query: { refresh: true } });
        expect(data).toEqual({ status: "DISCONNECTED", dueBy: null });
      }
      if (through !== "the replacement") {
        expect((await read(waiting.id)).status).toBe("CANCELLED");
        expect(await stockOf(testDb, variantId)).toBe(1);
      }
      const current = await replace(owner);
      expect((await read(waiting.id)).status).toBe("CANCELLED");
      expect(await stockOf(testDb, variantId)).toBe(1);
      expectNoCallFor(session, waiting.id);
      const next = await order();
      expect((await read(next.id)).stripeAccountId).toBe(current);
    },
  );

  test("an unpaid order whose old account was disconnected, but not cancelled in time, does not block its customer", async () => {
    const { old, order, owner, read, variantId } = await selling();
    const waiting = await order();
    await testDb.db
      .update(orderTable)
      .set({ stripeCouponId: `co_${waiting.id}` })
      .where(eq(orderTable.id, waiting.id));
    await updated(old, "rejected");
    const current = await replace(owner);
    expect((await read(waiting.id)).status).toBe("PENDING");
    await testDb.db
      .update(paymentAccountTable)
      .set({ status: "DISCONNECTED" })
      .where(eq(paymentAccountTable.stripeAccountId, old));
    const session = await sessionOf(testDb, waiting.id);
    stripe.unreadable.add(session);
    const next = await order();
    expect((await read(waiting.id)).status).toBe("CANCELLED");
    expect(await read(next.id)).toMatchObject({
      status: "PENDING",
      stripeAccountId: current,
    });
    expect(await stockOf(testDb, variantId)).toBe(0);
    expectNoCallFor(session, waiting.id);
  });

  test("a Stripe that does not answer replaces nothing", async () => {
    const owner = await merchant();
    const old = await openPayments(testDb, owner);
    await disconnect(old);
    const rows = await accountsOf(owner.organizationId);
    stripe.downFor.add(owner.organizationId);
    const { error } = await owner.payments["payment-account"].link.post({
      country: "FR",
    });
    expect(error).toMatchObject({
      status: 503,
      value: { code: "STRIPE_ACCOUNT_UNAVAILABLE" },
    });
    expect(await accountsOf(owner.organizationId)).toEqual(rows);
  });
});

describe.concurrent("One unpaid order per customer and store", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  const statusOf = async (id: string) =>
    (
      await testDb.db.query.order.findFirst({
        columns: { status: true },
        where: { id },
      })
    )?.status;

  const filledShopper = async (variantId: string) => {
    const shopper = await createShopper(testDb);
    const { error } = await shopper.cart.patch(
      { items: { add: [{ variantId, quantity: 1 }] } },
      query,
    );
    expect(error).toBeNull();
    return shopper;
  };

  test("a second checkout cancels the first and closes its Stripe page at once", async () => {
    const variant = await createTestVariant(testDb, { stock: 5 });
    const shopper = await filledShopper(variant.id);
    const first = await shopper.checkout.post({ delivery }, query);
    expectDefined(first.data);
    const firstSession = await sessionOf(testDb, first.data.order.id);
    const second = await shopper.checkout.post({ delivery }, query);
    expect(second.error).toBeNull();
    expectDefined(second.data);
    expect(await statusOf(first.data.order.id)).toBe("CANCELLED");
    expect(stripe.statuses.get(firstSession)).toBe("expired");
    expect(stripe.expire).toHaveBeenCalledWith(
      firstSession,
      {},
      { stripeAccount: await stripeAccountOf(testDb, first.data.order.id) },
    );
    expect(await stockOf(testDb, variant.id)).toBe(4);
  });

  test("a checkout that overlaps another is refused, even when the other ends first, and leaves that one open", async () => {
    const variant = await createTestVariant(testDb, { stock: 5 });
    const shopper = await filledShopper(variant.id);
    const arrived = Promise.withResolvers<void>();
    const firstDone = Promise.withResolvers<void>();
    let calls = 0;
    stripe.beforeCreate.set(variant.productName, () => {
      calls += 1;
      if (calls === 1) {
        return arrived.promise;
      }
      arrived.resolve();
      return firstDone.promise;
    });
    const replies = [
      shopper.checkout.post({ delivery }, query),
      shopper.checkout.post({ delivery }, query),
    ];
    await Promise.race(replies);
    firstDone.resolve();
    const both = await Promise.all(replies);
    const placed = both.flatMap(({ data }) => (data ? [data.order.id] : []));
    expect(placed).toHaveLength(1);
    expect(both.map(({ error }) => error)).toContainEqual(
      expect.objectContaining({
        status: 409,
        value: expect.objectContaining({ code: "CHECKOUT_IN_PROGRESS" }),
      }),
    );
    expect(await Promise.all(placed.map(statusOf))).toEqual(["PENDING"]);
    const user = await testDb.db.query.user.findFirst({
      columns: { email: true },
      where: { id: shopper.userId },
    });
    expectDefined(user);
    const sessions = await Promise.all(
      stripe.create.mock.calls.flatMap(([params], index) =>
        params?.customer_email === user.email
          ? [
              stripe.create.mock.results[index]?.value as Promise<{
                id: string;
              }>,
            ]
          : [],
      ),
    );
    expect(sessions).toHaveLength(2);
    const open = sessions.filter(
      ({ id }) => stripe.statuses.get(id) === "open",
    );
    expect(open).toHaveLength(1);
    const pending = await testDb.db.query.order.findMany({
      columns: { stripeSessionId: true },
      where: { status: "PENDING", customer: { userId: shopper.userId } },
    });
    expect(pending.map(({ stripeSessionId }) => stripeSessionId)).toEqual(
      open.map(({ id }) => id),
    );
    expect(await stockOf(testDb, variant.id)).toBe(4);
  });

  test("of two checkouts for the last unit, the other is told one is open, not that stock is short", async () => {
    const variant = await createTestVariant(testDb, { stock: 1 });
    const shopper = await filledShopper(variant.id);
    meetAtStripe(stripe.beforeCreate, variant.productName, 2);
    const both = await Promise.all([
      shopper.checkout.post({ delivery }, query),
      shopper.checkout.post({ delivery }, query),
    ]);
    expect(both.filter(({ data }) => data)).toHaveLength(1);
    expect(both.map(({ error }) => error)).toContainEqual(
      expect.objectContaining({
        status: 409,
        value: expect.objectContaining({ code: "CHECKOUT_IN_PROGRESS" }),
      }),
    );
    expect(await stockOf(testDb, variant.id)).toBe(0);
  });

  test("a checkout refused because another was placed settles that one if it is already paid", async () => {
    const variant = await createTestVariant(testDb, { stock: 5 });
    const shopper = await filledShopper(variant.id);
    const arrived = Promise.withResolvers<void>();
    const firstPaid = Promise.withResolvers<void>();
    let calls = 0;
    stripe.beforeCreate.set(variant.productName, () => {
      calls += 1;
      if (calls === 1) {
        return arrived.promise;
      }
      arrived.resolve();
      return firstPaid.promise;
    });
    const replies = [
      shopper.checkout.post({ delivery }, query),
      shopper.checkout.post({ delivery }, query),
    ];
    const { data } = await Promise.race(replies);
    expectDefined(data);
    const session = await sessionOf(testDb, data.order.id);
    stripe.statuses.set(session, "complete");
    firstPaid.resolve();
    const both = await Promise.all(replies);
    expect(both.map(({ error }) => error)).toContainEqual(
      expect.objectContaining({
        status: 409,
        value: expect.objectContaining({ code: "CHECKOUT_IN_PROGRESS" }),
      }),
    );
    expect(await statusOf(data.order.id)).toBe("PAID");
    expect(stripe.statuses.get(session)).toBe("complete");
    expect(await stockOf(testDb, variant.id)).toBe(4);
  });

  test("a checkout that Stripe fails after another was placed is told one is open", async () => {
    const variant = await createTestVariant(testDb, { stock: 5 });
    const shopper = await filledShopper(variant.id);
    const arrived = Promise.withResolvers<void>();
    const placed = Promise.withResolvers<void>();
    let calls = 0;
    stripe.beforeCreate.set(variant.productName, async () => {
      calls += 1;
      if (calls === 1) {
        arrived.resolve();
        await placed.promise;
        throw new Error("Stripe is down");
      }
    });
    const late = Promise.resolve(shopper.checkout.post({ delivery }, query));
    await arrived.promise;
    const { data } = await shopper.checkout.post({ delivery }, query);
    expectDefined(data);
    placed.resolve();
    expect((await late).error).toMatchObject({
      status: 409,
      value: { code: "CHECKOUT_IN_PROGRESS" },
    });
    expect(await statusOf(data.order.id)).toBe("PENDING");
    expect(await stockOf(testDb, variant.id)).toBe(4);
  });

  test("a checkout is refused when the one it overlaps was already recorded as paid", async () => {
    const variant = await createTestVariant(testDb, { stock: 5 });
    const shopper = await filledShopper(variant.id);
    const arrived = Promise.withResolvers<void>();
    const firstPaid = Promise.withResolvers<void>();
    let calls = 0;
    stripe.beforeCreate.set(variant.productName, () => {
      calls += 1;
      if (calls === 1) {
        return arrived.promise;
      }
      arrived.resolve();
      return firstPaid.promise;
    });
    const replies = [
      shopper.checkout.post({ delivery }, query),
      shopper.checkout.post({ delivery }, query),
    ];
    const { data } = await Promise.race(replies);
    expectDefined(data);
    await payOrder(data.order);
    expect(await statusOf(data.order.id)).toBe("PAID");
    firstPaid.resolve();
    const both = await Promise.all(replies);
    expect(both.map(({ error }) => error)).toContainEqual(
      expect.objectContaining({
        status: 409,
        value: expect.objectContaining({ code: "CHECKOUT_IN_PROGRESS" }),
      }),
    );
    expect(await stockOf(testDb, variant.id)).toBe(4);
  });

  test("of two checkouts waiting for the last unit, the refused one settles the other, already paid", async () => {
    const variant = await createTestVariant(testDb, { stock: 1 });
    const shopper = await filledShopper(variant.id);
    const { inventoryId } = variant;
    const both = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: inventoryTable.id })
          .from(inventoryTable)
          .where(eq(inventoryTable.id, inventoryId))
          .for("update"),
      () =>
        Promise.all([
          shopper.checkout.post({ delivery }, query),
          shopper.checkout.post({ delivery }, query),
        ]),
      async (tx) => {
        const [holder] = await tx.execute<{ pid: number }>(
          sql`select pg_backend_pid() as pid`,
        );
        await waitFor(async () => {
          const waiting = await testDb.db.execute(
            sql`with first as (select pid from pg_stat_activity where ${holder?.pid}::int = any(pg_blocking_pids(pid)))
              select pid from first union select pid from pg_stat_activity where pg_blocking_pids(pid) && array(select pid from first)`,
          );
          expect(waiting.length).toBe(2);
        });
        const sessions = await Promise.all(
          stripe.create.mock.calls.flatMap((call, index) =>
            JSON.stringify(call).includes(variant.productName)
              ? [stripe.create.mock.results[index]?.value]
              : [],
          ),
        );
        for (const { id } of sessions as { id: string }[]) {
          stripe.statuses.set(id, "complete");
        }
      },
    );
    const placed = both.flatMap(({ data }) => (data ? [data.order.id] : []));
    expect(placed).toHaveLength(1);
    expect(both.map(({ error }) => error)).toContainEqual(
      expect.objectContaining({
        status: 409,
        value: expect.objectContaining({ code: "CHECKOUT_IN_PROGRESS" }),
      }),
    );
    expect(await Promise.all(placed.map(statusOf))).toEqual(["PAID"]);
    expect(await stockOf(testDb, variant.id)).toBe(0);
  });

  test("a checkout is refused when the order it would replace is paid while it opens its Stripe page", async () => {
    const variant = await createTestVariant(testDb, { stock: 5 });
    const shopper = await filledShopper(variant.id);
    const first = await shopper.checkout.post({ delivery }, query);
    expectDefined(first.data);
    const { order } = first.data;
    stripe.beforeCreate.set(variant.productName, () => payOrder(order));
    const second = await shopper.checkout.post({ delivery }, query);
    expect(second.error).toMatchObject({
      status: 409,
      value: { code: "CHECKOUT_IN_PROGRESS" },
    });
    expect(await statusOf(order.id)).toBe("PAID");
    expect(await stockOf(testDb, variant.id)).toBe(4);
    stripe.beforeCreate.delete(variant.productName);
    const { error } = await shopper.cart.patch(
      { items: { add: [{ variantId: variant.id, quantity: 1 }] } },
      query,
    );
    expect(error).toBeNull();
    const next = await shopper.checkout.post({ delivery }, query);
    expect(next.error).toBeNull();
    expect(await statusOf(order.id)).toBe("PAID");
  });

  test("a checkout is refused when another order is paid while it waits for the customer", async () => {
    const variant = await createTestVariant(testDb, { stock: 5 });
    const shopper = await filledShopper(variant.id);
    const { error } = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: customerTable.id })
          .from(customerTable)
          .where(eq(customerTable.userId, shopper.userId))
          .for("no key update"),
      () => shopper.checkout.post({ delivery }, query),
      () => createTestOrder(testDb, shopper.userId, "PAID"),
    );
    expect(error).toMatchObject({
      status: 409,
      value: { code: "CHECKOUT_IN_PROGRESS" },
    });
    expect(await stockOf(testDb, variant.id)).toBe(5);
  });

  test("a checkout after the first one was paid is refused, and settles that payment even without its webhook", async () => {
    const variant = await createTestVariant(testDb, { stock: 5 });
    const shopper = await filledShopper(variant.id);
    const first = await shopper.checkout.post({ delivery }, query);
    expectDefined(first.data);
    const { order } = first.data;
    stripe.statuses.set(await sessionOf(testDb, order.id), "complete");
    const second = await shopper.checkout.post({ delivery }, query);
    expect(second.error?.status).toBe(409);
    expect(second.error?.value).toMatchObject({
      code: "CHECKOUT_IN_PROGRESS",
    });
    expect(await statusOf(order.id)).toBe("PAID");
    await payOrder(order);
    expect(await statusOf(order.id)).toBe("PAID");
    expect(await stockOf(testDb, variant.id)).toBe(4);
  });
});

afterAll(() => expectNoDrift(testDb));
