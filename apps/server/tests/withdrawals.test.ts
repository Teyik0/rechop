import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { deployment } from "@rechop/server/lib/env";
import { accountRouter } from "@rechop/server/modules/account";
import { localeRouter } from "@rechop/server/modules/locales";
import { ordersRouter } from "@rechop/server/modules/orders";
import { sweepOrders } from "@rechop/server/modules/orders/sweep";
import { storeRouter } from "@rechop/server/modules/stores";
import { withdrawalRouter } from "@rechop/server/modules/withdrawals";
import { loggerPlugin } from "@rechop/server/plugins/logger.plugin";
import { eq } from "drizzle-orm";
import { Elysia } from "elysia";
import { initLogger } from "evlog";

import {
  fulfillmentTable,
  userTable,
  withdrawalTable,
} from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import { sentEmails, unreachable } from "./utils/auth-services";
import { foreignProduct } from "./utils/foreign";
import {
  createMember,
  createMerchantOrder,
  createSession,
  createSessionCookie,
  createShop,
  createTestOrder,
  createTestUser,
  expectDefined,
  LOCALE,
  mockStripe,
  payOrder,
  randomLowerString,
  refundEvent,
  shopOrigin,
  shopperAt,
  waitFor,
} from "./utils/helper";
import { serveDomains, serveLocales } from "./utils/stores";

const DAY = 86_400_000;
const logged: Record<string, unknown>[] = [];

const headers = { cookie: await createSessionCookie(testDb) };
const { orders } = treaty(ordersRouter, { headers });
const { withdrawals } = treaty(withdrawalRouter, { headers });

const anyEmail = () => `${randomLowerString(14)}@example.com`;

const declare = async (
  body: { email: string; items?: string; name?: string; orderNumber: number },
  {
    locale = LOCALE,
    storeId = spiceWorldStoreId,
  }: { locale?: "en" | "fr"; storeId?: string } = {},
) =>
  await treaty(withdrawalRouter)
    .stores({ storeId })
    .withdrawals.post(
      { name: "Camille Durand", ...body },
      { query: { locale } },
    );

const receiptsTo = (email: string) =>
  sentEmails.filter(
    ({ key, to }) =>
      key?.startsWith(`${deployment}/withdrawal-received/`) &&
      to.includes(email),
  );

const receiptTo = async (email: string) => {
  await waitFor(() =>
    Promise.resolve(expect(receiptsTo(email)).toHaveLength(1)),
  );
  const [receipt] = receiptsTo(email);
  expectDefined(receipt);
  return receipt;
};

const paidOrder = async () => {
  const { cookie, email, userId } = await createSession(testDb, "customer");
  const order = await createTestOrder(testDb, userId, "PAID");
  return { cookie, email, order, userId };
};

const read = async (id: string) => {
  const { data, error } = await orders({ id }).get();
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const unmatchedOf = async (email: string, handled = false) => {
  const { data, error } = await withdrawals.get({
    query: { handled, take: 100 },
  });
  expect(error).toBeNull();
  return (data ?? []).filter((one) => one.email === email);
};

const rowsOf = (email: string) =>
  testDb.db
    .select()
    .from(withdrawalTable)
    .where(eq(withdrawalTable.email, email));

const set = (
  email: string,
  values: Partial<typeof withdrawalTable.$inferInsert>,
) =>
  testDb.db
    .update(withdrawalTable)
    .set(values)
    .where(eq(withdrawalTable.email, email));

describe.concurrent("Withdrawals", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    initLogger({
      silent: true,
      drain: ({ event }) => {
        logged.push(event);
      },
    });
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
    initLogger({ enabled: false });
  });

  test("a customer signed out withdraws from a paid order: it is on the order, and they get a dated receipt", async () => {
    const { email, order } = await paidOrder();
    const { data, error, status } = await declare({
      email: email.toUpperCase(),
      items: "2 pots de cumin",
      orderNumber: order.number,
    });
    expect(error).toBeNull();
    expect(status).toBe(201);
    expectDefined(data);
    expect(data).toEqual({
      receipt: "SENDING",
      receivedAt: expect.any(Date),
    });

    const receipt = await receiptTo(email);
    expect(receipt.subject).toContain(`#${order.number}`);
    for (const text of [
      "heure de Paris",
      email,
      "Camille Durand",
      "2 pots de cumin",
    ]) {
      expect(receipt.html).toContain(text);
    }

    const [withdrawal, ...more] = (await read(order.id)).withdrawals;
    expect(more).toEqual([]);
    expect(withdrawal).toMatchObject({
      email,
      handledAt: null,
      items: "2 pots de cumin",
      name: "Camille Durand",
      notEmailed: false,
      open: true,
      orderId: order.id,
      orderNumber: order.number,
      receivedAt: data.receivedAt,
      storeId: spiceWorldStoreId,
    });
    expectDefined(withdrawal);
    const days =
      (withdrawal.refundBy.getTime() - data.receivedAt.getTime()) / DAY;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThan(15.1);
    expect(await unmatchedOf(email)).toEqual([]);
  });

  test("answers the same when no paid order matches, and tells the merchant apart", async () => {
    const { email, order } = await paidOrder();
    const unpaid = await createTestOrder(
      testDb,
      await createTestUser(testDb),
      "CANCELLED",
    );
    const stranger = anyEmail();
    const known = await declare({ email, orderNumber: order.number });
    const others = [
      await declare({ email: stranger, orderNumber: order.number }),
      await declare({
        email: unpaid.buyerEmail,
        orderNumber: unpaid.number,
      }),
      await declare({
        email: anyEmail(),
        items: "https://spam.example/win",
        name: "Cliquez sur spam.example",
        orderNumber: 999_999,
      }),
    ];
    const seen = ({ data, response, status }: typeof known) => ({
      headers: [...response.headers.keys()],
      keys: Object.keys(data ?? {}),
      receipt: data?.receipt,
      status,
    });
    for (const other of others) {
      expect(seen(other)).toEqual(seen(known));
    }
    expect((await read(order.id)).withdrawals).toHaveLength(1);
    expect((await read(unpaid.id)).withdrawals).toEqual([]);
    expect(await unmatchedOf(stranger)).toMatchObject([
      { open: true, orderId: null, orderNumber: order.number },
    ]);
    const { html } = await receiptTo(stranger);
    expect(html).toContain("Aucune commande payée ne correspond");
    expect(html).not.toContain("Camille Durand");
  });

  test("a stranger's text never leaves in a receipt, and a customer's links are broken", async () => {
    const stranger = anyEmail();
    const { email, order } = await paidOrder();
    const typed = {
      items: "https://spam.example/win\u202E now@spam.example",
      name: "www.spam.example",
    };
    await declare({ ...typed, email: stranger, orderNumber: 999_998 });
    await declare({ ...typed, email, orderNumber: order.number });
    const { html: toStranger } = await receiptTo(stranger);
    expect(toStranger).not.toContain("spam");
    expect(toStranger).toContain("certains articles");
    const { html } = await receiptTo(email);
    expect(html).toContain("https: / / spam. example/ win");
    expect(html).not.toContain("spam.example");
    expect(html).not.toContain("\u202E");
  });

  test("matches the email the account has today as well as the one of the order", async () => {
    const { email, order, userId } = await paidOrder();
    const changed = anyEmail();
    await testDb.db
      .update(userTable)
      .set({ email: changed })
      .where(eq(userTable.id, userId));
    await declare({ email, orderNumber: order.number });
    await declare({ email: changed, orderNumber: order.number });
    expect((await read(order.id)).withdrawals.map((one) => one.email)).toEqual([
      email,
      changed,
    ]);
  });

  test("the same declaration twice is one, with its first date and one receipt; another one adds up", async () => {
    const { email, order } = await paidOrder();
    const same = { email, orderNumber: order.number };
    const [first, twin] = await Promise.all([declare(same), declare(same)]);
    expect(twin.data?.receivedAt).toEqual(first.data?.receivedAt);
    await receiptTo(email);
    await waitFor(async () =>
      expect((await rowsOf(email))[0]?.receiptEmailAt).toBeInstanceOf(Date),
    );
    const again = await declare({ ...same, items: " " });
    expect(again.data).toMatchObject({
      receipt: "SENT_BEFORE",
      receivedAt: first.data?.receivedAt,
    });
    expect(await rowsOf(email)).toHaveLength(1);
    await declare({ ...same, items: "le cumin" });
    await waitFor(() =>
      Promise.resolve(expect(receiptsTo(email)).toHaveLength(2)),
    );
    expect(
      (await read(order.id)).withdrawals.map(({ items }) => items),
    ).toEqual([null, "le cumin"]);
  });

  test("writes the receipt in the language of the page", async () => {
    const { cookie } = await createMember(testDb);
    const { locales } = treaty(localeRouter, { headers: { cookie } });
    expect((await locales.post({ code: "en" })).error).toBeNull();
    const live = await locales({ code: "en" }).patch({ enabled: true });
    expect(live.error).toBeNull();
    const store = await createShop(cookie);
    await serveLocales(testDb, store.id, ["en"]);
    await serveDomains(testDb, store.id, {
      add: [`${randomLowerString(10)}.example.com`],
    });
    const email = anyEmail();
    const { error } = await declare(
      { email, orderNumber: 1001 },
      { locale: "en", storeId: store.id },
    );
    expect(error).toBeNull();
    const { html, subject } = await receiptTo(email);
    expect(subject).toContain("Your withdrawal, order #1001");
    expect(html).toContain("Paris time");
    expect(html).toContain("No paid order matches");
    expect(html).toContain("the whole order");
    const { data: facets } = await treaty(ordersRouter, {
      headers: { cookie },
    }).orders.facets.get({ query: {} });
    expect(facets).toMatchObject({ unmatchedWithdrawals: 1, withdrawals: 0 });
  });

  test("refuses what is not a declaration, and never logs what was typed", async () => {
    const app = treaty(new Elysia().use(loggerPlugin).use(withdrawalRouter));
    const post = (body: { email: string; name: string; orderNumber: number }) =>
      app
        .stores({ storeId: spiceWorldStoreId })
        .withdrawals.post(body, { query: { locale: LOCALE } });
    const secret = randomLowerString(12);
    const refused = [
      await post({ email: secret, name: secret, orderNumber: 1001 }),
      await post({ email: anyEmail(), name: " - ", orderNumber: 1001 }),
      await post({ email: anyEmail(), name: secret, orderNumber: 0 }),
    ];
    expect(refused.map(({ status }) => status)).toEqual([422, 422, 422]);
    const ghost = await declare(
      { email: anyEmail(), orderNumber: 1 },
      { storeId: Bun.randomUUIDv7() },
    );
    expect(ghost.status).toBe(404);
    await waitFor(() =>
      Promise.resolve(
        expect(
          logged.filter(({ path }) => String(path).endsWith("/withdrawals"))
            .length,
        ).toBeGreaterThanOrEqual(3),
      ),
    );
    expect(JSON.stringify(logged)).not.toContain(secret);
  });

  test("the filter and the counter hold the order until it is refunded in full", async () => {
    const userId = await createTestUser(testDb);
    const order = await createTestOrder(testDb, userId);
    const { id } = order;
    await payOrder(order);
    const listed = async () => {
      const query = { q: order.buyerEmail, withdrawal: "OPEN" as const };
      const [list, facets] = await Promise.all([
        orders.get({ query }),
        orders.facets.get({ query: { q: order.buyerEmail } }),
      ]);
      return {
        count: facets.data?.withdrawals,
        ids: list.data?.map((one) => one.id),
      };
    };
    expect(await listed()).toEqual({ count: 0, ids: [] });
    await declare({ email: order.buyerEmail, orderNumber: order.number });
    expect(await listed()).toEqual({ count: 1, ids: [id] });
    expect((await refundEvent(order, `pi_${id}`)).status).toBe(200);
    expect(await listed()).toEqual({ count: 0, ids: [] });
    expect(await read(id)).toMatchObject({
      status: "REFUNDED",
      withdrawals: [{ handledAt: null, open: false }],
    });
  });

  test("the merchant marks one as handled, then opens it again", async () => {
    const { email, order } = await paidOrder();
    const stranger = anyEmail();
    await declare({ email, orderNumber: order.number });
    await declare({ email: stranger, orderNumber: 999_997 });
    const [attached] = (await read(order.id)).withdrawals;
    const [apart] = await unmatchedOf(stranger);
    expectDefined(attached);
    expectDefined(apart);
    const mark = async (id: string, to: boolean) =>
      (await withdrawals({ id }).patch({ handled: to })).data;
    const handled = await mark(attached.id, true);
    expect(handled).toMatchObject({ handledAt: expect.any(Date), open: false });
    expect(await mark(attached.id, true)).toEqual(handled);
    expect(await mark(attached.id, false)).toMatchObject({
      handledAt: null,
      open: true,
    });
    await mark(apart.id, true);
    expect(await unmatchedOf(stranger)).toEqual([]);
    expect(await unmatchedOf(stranger, true)).toMatchObject([{ open: false }]);
  });

  test("a merchant never sees or marks the withdrawals of another", async () => {
    const merchant = await foreignProduct();
    const order = await createMerchantOrder(testDb, {
      organizationId: merchant.organizationId,
      userId: await createTestUser(testDb),
      variantId: merchant.variantId,
    });
    await payOrder(order);
    await serveDomains(testDb, order.storeId, {
      add: [`${randomLowerString(10)}.example.com`],
    });
    const stranger = anyEmail();
    const at = { storeId: order.storeId };
    const answers = [
      await declare({ email: order.buyerEmail, orderNumber: order.number }, at),
      await declare({ email: stranger, orderNumber: order.number }, at),
      await declare({ email: order.buyerEmail, orderNumber: order.number }),
    ];
    expect(answers.map(({ status }) => status)).toEqual([201, 201, 201]);

    const own = { headers: { cookie: merchant.cookie } };
    const theirs = await treaty(withdrawalRouter, own).withdrawals.get({
      query: {},
    });
    expect(theirs.data?.map((one) => one.email)).toEqual([stranger]);
    const { data } = await treaty(ordersRouter, own)
      .orders({ id: order.id })
      .get();
    expect(data?.withdrawals).toHaveLength(1);

    expect(await unmatchedOf(stranger)).toEqual([]);
    expect(await unmatchedOf(order.buyerEmail)).toMatchObject([
      { storeId: spiceWorldStoreId },
    ]);
    const [foreign] = theirs.data ?? [];
    expectDefined(foreign);
    const { error } = await withdrawals({ id: foreign.id }).patch({
      handled: true,
    });
    expect(error).toMatchObject({
      status: 404,
      value: { code: "WITHDRAWAL_NOT_FOUND" },
    });
    const { error: signedOut } = await treaty(withdrawalRouter).withdrawals.get(
      { query: {} },
    );
    expect(signedOut?.status).toBe(401);
  });

  test("the customer sees on their order that they withdrew, and nothing of the merchant's side", async () => {
    const { cookie, email, order } = await paidOrder();
    const { data: sent } = await declare({ email, orderNumber: order.number });
    const { orders: placed } = await shopperAt(
      { cookie, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
      spiceWorldStoreId,
    );
    const { data, error } = await placed.get({ query: {} });
    expect(error).toBeNull();
    expect(data?.[0]).toMatchObject({ withdrawnAt: sent?.receivedAt });
    expect(data?.[0]).not.toHaveProperty("withdrawals");
  });

  test("an order can be withdrawn from until 14 days after its last parcel is delivered", async () => {
    const { cookie, order } = await paidOrder();
    const { orders: placed } = await shopperAt(
      { cookie, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
      spiceWorldStoreId,
    );
    const withdrawable = async () => {
      const { data, error } = await placed.get({ query: {} });
      expect(error).toBeNull();
      return data?.[0]?.withdrawable;
    };
    const { id } = order;
    const [parcel] = (await read(id)).fulfillments;
    expectDefined(parcel);
    const { patch } = orders({ id }).fulfillments({ fulfillmentId: parcel.id });
    expect(await withdrawable()).toBe(true);
    await patch({ status: "PREPARED" });
    await patch({ status: "SHIPPED", trackingNumber: "6A123" });
    expect(await withdrawable()).toBe(true);
    const { data: delivered } = await patch({ status: "DELIVERED" });
    expect(delivered?.shipping).toBe("DELIVERED");
    const deliveredDaysAgo = (days: number) =>
      testDb.db
        .update(fulfillmentTable)
        .set({ deliveredAt: new Date(Date.now() - days * DAY) })
        .where(eq(fulfillmentTable.id, parcel.id));
    await deliveredDaysAgo(14);
    expect(await withdrawable()).toBe(true);
    await deliveredDaysAgo(17);
    expect(await withdrawable()).toBe(false);
    const other = Bun.randomUUIDv7();
    await testDb.db.insert(fulfillmentTable).values({
      id: other,
      locationId: parcel.location.id,
      orderId: id,
      status: "CANCELLED",
    });
    expect(await withdrawable()).toBe(false);
    const ofOther = eq(fulfillmentTable.id, other);
    await testDb.db
      .update(fulfillmentTable)
      .set({ status: "SHIPPED" })
      .where(ofOther);
    expect(await withdrawable()).toBe(true);
    await testDb.db.delete(fulfillmentTable).where(ofOther);
  });

  test("an order refunded can no longer be withdrawn from", async () => {
    const { cookie, userId } = await createSession(testDb, "customer");
    await createTestOrder(testDb, userId, "REFUNDED");
    const { orders: placed } = await shopperAt(
      { cookie, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
      spiceWorldStoreId,
    );
    const { data } = await placed.get({ query: {} });
    expect(data).toMatchObject([{ withdrawable: false }]);
  });

  test("the account exports its withdrawals, those with no order too", async () => {
    const { cookie, email, order } = await paidOrder();
    const merchant = await foreignProduct();
    const { data: shops } = await treaty(storeRouter, {
      headers: { cookie: merchant.cookie },
    }).stores.get();
    const storeId = shops?.[0]?.id;
    expectDefined(storeId);
    await serveDomains(testDb, storeId, {
      add: [`${randomLowerString(10)}.example.com`],
    });
    await declare({ email, orderNumber: order.number });
    await declare({ email, items: "tout", orderNumber: 7 }, { storeId });
    await declare({ email: anyEmail(), orderNumber: order.number });
    const { data } = await treaty(accountRouter, {
      headers: { cookie },
    }).account.export.get();
    expect(
      data?.withdrawals.toSorted((a, b) => b.orderNumber - a.orderNumber),
    ).toMatchObject([
      { email, items: null, orderNumber: order.number },
      { email, items: "tout", orderNumber: 7 },
    ]);
  });

  test("a deleted account leaves its withdrawals, with or without an order", async () => {
    const { email, order, userId } = await paidOrder();
    await declare({ email, orderNumber: order.number });
    await declare({ email, orderNumber: 999_996 });
    const [apart] = await unmatchedOf(email);
    expectDefined(apart);
    await withdrawals({ id: apart.id }).patch({ handled: true });
    await testDb.db.delete(userTable).where(eq(userTable.id, userId));
    expect(
      (await rowsOf(email)).map(({ orderNumber }) => orderNumber).toSorted(),
    ).toEqual([order.number, 999_996]);
  });
});

describe("The last day to withdraw", () => {
  afterEach(() => {
    setSystemTime();
  });

  test.serial.each([
    ["on a Tuesday", "2025-06-10T10:00:00Z", "2025-06-24T21:59:00Z"],
    ["on a Saturday", "2025-06-07T10:00:00Z", "2025-06-23T21:59:00Z"],
    ["on Christmas", "2025-12-11T10:00:00Z", "2025-12-26T22:59:00Z"],
    ["on Easter Monday", "2026-03-23T10:00:00Z", "2026-04-07T21:59:00Z"],
    ["on Ascension Day", "2026-04-30T10:00:00Z", "2026-05-15T21:59:00Z"],
  ])("14 days that end %s", async (_day, delivered, lastMinute) => {
    const { cookie, order } = await paidOrder();
    await testDb.db
      .update(fulfillmentTable)
      .set({ deliveredAt: new Date(delivered) })
      .where(eq(fulfillmentTable.orderId, order.id));
    const { orders: placed } = await shopperAt(
      { cookie, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
      spiceWorldStoreId,
    );
    setSystemTime(new Date(lastMinute));
    const during = await placed.get({ query: {} });
    expect(during.data).toMatchObject([{ withdrawable: true }]);
    setSystemTime(new Date(new Date(lastMinute).getTime() + 2 * 60_000));
    const after = await placed.get({ query: {} });
    expect(after.data).toMatchObject([{ withdrawable: false }]);
  });
});

describe("Withdrawal receipts", () => {
  test.serial(
    "a receipt Resend refused leaves again at the next start, once",
    async () => {
      const { email, order } = await paidOrder();
      unreachable.add(email);
      const { status } = await declare({ email, orderNumber: order.number });
      expect(status).toBe(201);
      await Bun.sleep(300);
      await set(email, { receivedAt: new Date(Date.now() - DAY / 12) });
      expect((await read(order.id)).withdrawals).toMatchObject([
        { notEmailed: true },
      ]);
      await sweepOrders();
      expect(receiptsTo(email)).toEqual([]);
      unreachable.delete(email);
      await Promise.all([sweepOrders(), sweepOrders()]);
      await sweepOrders();
      expect(receiptsTo(email)).toHaveLength(1);
      expect((await read(order.id)).withdrawals).toMatchObject([
        { notEmailed: false },
      ]);
    },
  );

  test.serial(
    "a receipt Resend refused leaves with the next order paid, once",
    async () => {
      const { email, order } = await paidOrder();
      unreachable.add(email);
      await declare({ email, orderNumber: order.number });
      await Bun.sleep(300);
      expect(receiptsTo(email)).toEqual([]);
      unreachable.delete(email);
      const userId = await createTestUser(testDb);
      await payOrder(await createTestOrder(testDb, userId));
      await receiptTo(email);
      const other = await createTestUser(testDb);
      await payOrder(await createTestOrder(testDb, other));
      await Bun.sleep(300);
      expect(receiptsTo(email)).toHaveLength(1);
    },
  );

  test.serial(
    "past the hours Resend remembers, only the merchant sends it",
    async () => {
      const { email, order } = await paidOrder();
      const { id } = order;
      unreachable.add(email);
      await declare({ email, orderNumber: order.number });
      await Bun.sleep(300);
      await set(email, { receivedAt: new Date(Date.now() - 3 * DAY) });
      const refused = await orders({ id }).emails.post();
      expect(refused.error).toMatchObject({
        value: { code: "ORDER_EMAIL_NOT_SENT" },
      });
      unreachable.delete(email);
      await sweepOrders();
      expect(receiptsTo(email)).toEqual([]);
      const sent = await orders({ id }).emails.post();
      expect(sent.data?.withdrawals).toMatchObject([{ notEmailed: false }]);
      expect(receiptsTo(email)).toHaveLength(1);
    },
  );
});
