import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { legalRouter } from "@rechop/server/modules/legal";
import { locationRouter } from "@rechop/server/modules/locations";
import type * as LocationModel from "@rechop/server/modules/locations/model";
import { ordersRouter } from "@rechop/server/modules/orders";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { platformRouter } from "@rechop/server/modules/platform";
import { delegatedUsers } from "@rechop/server/plugins/auth.plugin";
import { openApiConfig } from "@rechop/server/plugins/openapi.plugin";
import { eq } from "drizzle-orm";
import { Elysia } from "elysia";

import {
  orderTable,
  paymentAccountTable,
  rateLimitTable,
  shippingRateTable,
  storeProductTable,
  userTable,
} from "../drizzle/schema";
import { testDb } from "./setup";
import { visitorOn } from "./utils/customers";
import { proveSite } from "./utils/guests";
import {
  business,
  createMember,
  createMerchantOrder,
  createSession,
  createTestUser,
  expectDefined,
  LOCALE,
  mockStripe,
  mockUtapi,
  publishTexts,
  randomLowerString,
} from "./utils/helper";
import { merchantTools } from "./utils/merchant";
import { hours, pickup, place as address } from "./utils/pickup-place";
import { openTestPayments, serveDomains, setPlan } from "./utils/stores";

await mockUtapi();
await mockStripe();

const DAY = 86_400_000;
const admin = await createSession(testDb, "member", { role: "admin" });
const platformAs = (headers: Record<string, string>) =>
  treaty(platformRouter, { headers }).platform;
const platform = platformAs({ cookie: admin.cookie });

const listed = async (organizationId: string) => {
  const { data, error } = await platform.merchants.get();
  expect(error).toBeNull();
  const found = data?.find(({ id }) => id === organizationId);
  expectDefined(found);
  return found;
};

const sheetOf = async (organizationId: string) => {
  const { data, error } = await platform
    .merchants({ id: organizationId })
    .get();
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const merchant = async () => {
  const { cookie, organizationId, user } = await createMember(testDb);
  return {
    ...merchantTools(testDb, cookie, organizationId),
    cookie,
    organizationId,
    owner: user,
  };
};

const sellingMerchant = async () => {
  const opened = await merchant();
  const store = await opened.createStore();
  const { variant } = await opened.createProduct([
    { storeId: store.id, amount: 1000 },
  ]);
  const { orders } = treaty(ordersRouter, {
    headers: { cookie: opened.cookie },
  });
  const place = async () =>
    await createMerchantOrder(testDb, {
      organizationId: opened.organizationId,
      userId: await createTestUser(testDb),
      variantId: variant.id,
    });
  const sell = async (values: Partial<typeof orderTable.$inferInsert>) => {
    const order = await place();
    await testDb.db
      .update(orderTable)
      .set({ status: "PAID", paidAt: new Date(), ...values })
      .where(eq(orderTable.id, order.id));
    return order;
  };
  const close = async (id: string, status: "CANCELLED" | "REFUNDED") => {
    const { error } = await orders({ id }).status.patch({ status });
    expect(error).toBeNull();
  };
  return { ...opened, close, orders, place, sell, store };
};

describe.concurrent("who opens the platform", () => {
  test("refuses everyone but a platform admin with two-factor authentication", async () => {
    const [member, unprotected, banned] = await Promise.all([
      createSession(testDb, "member", { organization: "own" }),
      createSession(testDb, "member", { role: "admin", twoFactor: false }),
      createSession(testDb, "member", { role: "admin" }),
    ]);
    await testDb.db
      .update(userTable)
      .set({ banned: true })
      .where(eq(userTable.id, banned.userId));

    const answers = await Promise.all(
      [
        platformAs({}),
        platformAs({ cookie: member.cookie }),
        platformAs({ cookie: unprotected.cookie }),
        platformAs({ cookie: banned.cookie }),
      ].flatMap((caller) => [
        caller.merchants.get(),
        caller.merchants({ id: testDb.shopOrganizationId }).get(),
        caller.users.get(),
        caller.users({ id: member.userId }).get(),
      ]),
    );

    expect(answers.map(({ status }) => status)).toEqual([
      ...Array.from({ length: 4 }, () => 401),
      ...Array.from({ length: 12 }, () => 403),
    ]);
    expect(answers[4]?.error).toMatchObject({
      value: { code: "PLATFORM_ADMIN_REQUIRED" },
    });
  });

  test("refuses the API key and the assistant of a platform admin", async () => {
    const owner = await createSession(testDb, "member", {
      organization: "own",
      role: "admin",
    });
    const { data: created, error } = await treaty(organizationRouter, {
      headers: { cookie: owner.cookie },
    }).organization["api-keys"].post({
      name: "agent",
      scopes: ["mcp:write"],
      expiresInDays: 1,
    });
    expect(error).toBeNull();
    expectDefined(created);
    const byKey = await platformAs({
      "x-api-key": created.key,
    }).merchants.get();

    const request = new Request("http://localhost/platform/merchants", {
      headers: { cookie: owner.cookie },
    });
    const [user] = await testDb.db
      .select()
      .from(userTable)
      .where(eq(userTable.id, owner.userId));
    expectDefined(user);
    delegatedUsers.set(request, { agent: { id: "chat", via: "chat" }, user });
    const byAssistant = await platformRouter.handle(request);

    expect([byKey.status, byAssistant.status]).toEqual([401, 401]);
    const signedIn = await platformAs({ cookie: owner.cookie }).merchants.get();
    expect(signedIn.status).toBe(200);
    expect(signedIn.response.headers.get("cache-control")).toBe(
      "private, no-store",
    );
  });

  test("stays out of the public API document", async () => {
    const docs = new Elysia().use(openApiConfig).use(platformRouter);
    const response = await docs.handle(
      new Request("http://localhost/openapi/json"),
    );
    expect(response.status).toBe(200);
    expect(JSON.stringify(await response.json())).not.toContain("/platform");
  });

  test("answers 404 for a merchant that does not exist", async () => {
    const { error } = await platform.merchants({ id: "nobody" }).get();
    expect(error).toMatchObject({
      status: 404,
      value: { code: "MERCHANT_NOT_FOUND" },
    });
  });
});

describe.concurrent("what stops a merchant", () => {
  test("ticks each setup step as the merchant does it, then its first sale", async () => {
    const opened = await merchant();
    const { cookie, organizationId, owner } = opened;
    const missing = async () => (await listed(organizationId)).missing;

    expect(await listed(organizationId)).toMatchObject({
      name: `Shop ${owner.id}`,
      owner: { name: owner.name, email: owner.email },
      state: "SETTING_UP",
      missing: ["PRODUCT", "PRICE", "SHIPPING", "SELLER", "PAYMENTS", "SITE"],
      payment: null,
      sales: [],
      firstSaleAt: null,
      lastSaleAt: null,
    });

    await opened.createProduct([], "DRAFT");
    expect(await missing()).toEqual([
      "PRICE",
      "SHIPPING",
      "SELLER",
      "PAYMENTS",
      "SITE",
    ]);

    const store = await opened.createStore();
    expect(await missing()).toEqual(["PRICE", "SELLER", "PAYMENTS", "SITE"]);
    const { variant } = await opened.createProduct([
      { storeId: store.id, amount: 1000 },
    ]);
    expect(await missing()).toEqual(["SELLER", "PAYMENTS", "SITE"]);

    await treaty(legalRouter, { headers: { cookie } }).seller.put(business, {
      headers: { "x-version": 0 },
    });
    expect(await missing()).toEqual(["SELLER", "PAYMENTS", "SITE"]);
    await publishTexts(cookie, LOCALE);
    expect(await missing()).toEqual(["PAYMENTS", "SITE"]);

    const paymentAccountId = await openTestPayments(testDb, organizationId);
    const dueBy = new Date(Date.now() + DAY);
    await testDb.db
      .update(paymentAccountTable)
      .set({ status: "ACTION_REQUIRED", dueBy })
      .where(eq(paymentAccountTable.id, paymentAccountId));
    expect(await listed(organizationId)).toMatchObject({
      missing: ["PAYMENTS", "SITE"],
      payment: { status: "ACTION_REQUIRED", dueBy },
    });
    await testDb.db
      .update(paymentAccountTable)
      .set({ status: "ACTIVE", dueBy: null })
      .where(eq(paymentAccountTable.id, paymentAccountId));

    const host = `${randomLowerString(10)}.example.com`;
    await serveDomains(testDb, store.id, { add: [host] });
    expect(await listed(organizationId)).toMatchObject({
      state: "READY",
      missing: [],
    });

    const order = await createMerchantOrder(testDb, {
      organizationId,
      userId: await createTestUser(testDb),
      variantId: variant.id,
    });
    expect((await listed(organizationId)).state).toBe("READY");
    const paidAt = new Date();
    await testDb.db
      .update(orderTable)
      .set({ status: "PAID", paidAt, applicationFeeAmount: 30 })
      .where(eq(orderTable.id, order.id));

    const sales = [
      { currency: "EUR", amount: order.totalAmount, orders: 1, fees: 30 },
    ];
    expect(await listed(organizationId)).toMatchObject({
      state: "SELLING",
      plan: "FREE",
      stores: 1,
      products: 2,
      sales,
      firstSaleAt: paidAt,
      lastSaleAt: paidAt,
    });
    expect(await sheetOf(organizationId)).toMatchObject({
      merchant: { id: organizationId, state: "SELLING", sales },
      stores: [{ id: store.id, name: store.name, hosts: [host], sales }],
      stripeUrl: `https://dashboard.stripe.com/test/connect/accounts/acct_test_${organizationId}`,
    });
  });

  test("shows a merchant once, with the account it takes payments on, whatever it replaced", async () => {
    const { organizationId } = await merchant();
    const replaced = await openTestPayments(testDb, organizationId);
    await testDb.db
      .update(paymentAccountTable)
      .set({ status: "DISCONNECTED", replacedAt: new Date() })
      .where(eq(paymentAccountTable.id, replaced));
    const stripeAccountId = `acct_test_new_${organizationId}`;
    await testDb.db.insert(paymentAccountTable).values({
      id: Bun.randomUUIDv7(),
      organizationId,
      stripeAccountId,
      status: "ACTIVE",
    });
    const { data } = await platform.merchants.get();
    expect(data?.filter(({ id }) => id === organizationId)).toMatchObject([
      { payment: { status: "ACTIVE" } },
    ]);
    expect((await sheetOf(organizationId)).stripeUrl).toEndWith(
      `/${stripeAccountId}`,
    );
  });
});

describe.concurrent("a merchant with two stores", () => {
  test("is stopped until one same store has a published price, a rate and a site", async () => {
    const opened = await merchant();
    const { organizationId } = opened;
    await setPlan(testDb, organizationId, "MAX");
    const priced = await opened.createStore();
    const reachable = await opened.createStore();
    expect(await listed(organizationId)).toMatchObject({
      plan: "MAX",
      stores: 2,
      products: 0,
    });
    const missing = async () => (await listed(organizationId)).missing;
    await testDb.db
      .delete(shippingRateTable)
      .where(eq(shippingRateTable.storeId, priced.id));
    await serveDomains(testDb, reachable.id, {
      add: [`${randomLowerString(10)}.example.com`],
    });

    await opened.createProduct([{ storeId: priced.id, amount: 1000 }], "DRAFT");
    expect(await missing()).toEqual(["PRICE", "SELLER", "PAYMENTS"]);
    await opened.createProduct([{ storeId: priced.id, amount: 1000 }]);
    expect(await missing()).toEqual(["PRICE", "SELLER", "PAYMENTS"]);

    const { product } = await opened.createProduct([
      { storeId: reachable.id, amount: 1000 },
    ]);
    expect(await missing()).toEqual(["SELLER", "PAYMENTS"]);
    await testDb.db.insert(storeProductTable).values({
      organizationId,
      storeId: reachable.id,
      productId: product.id,
    });
    expect(await missing()).toEqual(["PRICE", "SELLER", "PAYMENTS"]);
  });

  test("ships once it has a rate, or a location it sells from offers pickup", async () => {
    const opened = await merchant();
    const { cookie, organizationId } = opened;
    const store = await opened.createStore();
    const noRate = eq(shippingRateTable.storeId, store.id);
    const missing = async () => (await listed(organizationId)).missing;
    await testDb.db.delete(shippingRateTable).where(noRate);
    expect(await missing()).toContain("SHIPPING");

    const { locations } = treaty(locationRouter, { headers: { cookie } });
    const { data } = await locations.get();
    const [sold] = data ?? [];
    expectDefined(sold);
    const setPickup = async (body: LocationModel.patchBody, version: number) =>
      (
        await locations({ locationId: sold.id }).patch(body, {
          headers: { "x-version": version },
        })
      ).error;
    expect(
      await setPickup({ address, hours, pickup }, sold.version),
    ).toBeNull();
    expect(await missing()).not.toContain("SHIPPING");
    expect(await setPickup({ pickup: null }, sold.version + 1)).toBeNull();
    expect(await missing()).toContain("SHIPPING");
  });
});

describe.concurrent("what a merchant sells", () => {
  test("shows the revenue of the merchant's own dashboard, and nothing of another", async () => {
    const [mine, other] = await Promise.all([
      sellingMerchant(),
      sellingMerchant(),
    ]);
    const old = new Date(Date.now() - 31 * DAY);
    const recent = new Date(Date.now() - 28 * DAY);
    const placed = await mine.sell({ applicationFeeAmount: 30 });
    await mine.sell({
      applicationFeeAmount: 30,
      createdAt: recent,
      refundedAmount: 400,
    });
    await mine.sell({ applicationFeeAmount: 30, lostAmount: 100 });
    const refunded = await mine.sell({
      applicationFeeAmount: 30,
      stripePaymentIntentId: `pi_${crypto.randomUUID()}`,
    });
    await mine.close(refunded.id, "REFUNDED");
    await mine.sell({ createdAt: old, paidAt: old });
    await mine.close((await mine.place()).id, "CANCELLED");
    await other.sell({ applicationFeeAmount: 7 });

    const { data: revenue } = await mine.orders.revenue.get({
      query: { period: "30d" },
    });
    const own = revenue?.currencies.map(({ currency, days }) => ({
      currency,
      amount: days.reduce((sum, day) => sum + day.revenue, 0),
      orders: days.reduce((sum, day) => sum + day.orders, 0),
    }));

    const amount = 3 * placed.totalAmount - 500;
    expect(own).toEqual([{ currency: "EUR", amount, orders: 3 }]);
    const sales = [{ currency: "EUR" as const, amount, orders: 3, fees: 120 }];
    const [row, sheet, theirs] = await Promise.all([
      listed(mine.organizationId),
      sheetOf(mine.organizationId),
      listed(other.organizationId),
    ]);
    expect(row.sales).toEqual(sales);
    expect(row.firstSaleAt).toEqual(old);
    expect(sheet.merchant).toEqual(row);
    expect(sheet.stores).toEqual([
      { id: mine.store.id, name: mine.store.name, hosts: [], sales },
    ]);
    expect(theirs.sales).toEqual([
      { currency: "EUR", amount: placed.totalAmount, orders: 1, fees: 7 },
    ]);
  });

  test("counts the customer accounts of a merchant, never who opened them", async () => {
    const opened = await merchant();
    const { id: storeId } = await opened.createStore();
    expect((await listed(opened.organizationId)).customerAccounts).toBe(0);
    const site = await proveSite({
      organizationId: opened.organizationId,
      storeId,
    });
    const { email } = await visitorOn(site.origin, storeId).signUp();
    await visitorOn(site.origin, storeId).signUp();
    expect((await listed(opened.organizationId)).customerAccounts).toBe(2);
    const read = await sheetOf(opened.organizationId);
    expect(read.merchant.customerAccounts).toBe(2);
    expect(JSON.stringify(read)).not.toContain(email);
  });

  test("shows the team and the assistant, never a buyer", async () => {
    const opened = await sellingMerchant();
    const { organizationId, owner } = opened;
    const order = await opened.sell({
      buyerName: "Camille Acheteuse",
      buyerEmail: "camille@buyer.example",
    });
    expectDefined(order);
    await testDb.db.insert(rateLimitTable).values([
      {
        key: `chat:organization:${organizationId}`,
        count: 21,
        resetAt: new Date(Date.now() + DAY),
      },
    ]);

    const [sheet, { data: list }] = await Promise.all([
      sheetOf(organizationId),
      platform.merchants.get(),
    ]);

    expect(sheet.assistant).toEqual({ used: 20, max: 20 });
    expect(sheet.members).toEqual([
      expect.objectContaining({
        name: owner.name,
        email: owner.email,
        role: "owner",
        twoFactorEnabled: true,
      }),
    ]);
    const shown = JSON.stringify([sheet, list]);
    expect(shown).not.toContain("Camille");
    expect(shown).not.toContain("camille@buyer.example");
    expect(shown).not.toContain(order.id);
  });
});
