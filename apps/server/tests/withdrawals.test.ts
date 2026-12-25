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
import { ordersRouter } from "@rechop/server/modules/orders";
import { sweepOrders } from "@rechop/server/modules/orders/sweep";
import { productsRouter } from "@rechop/server/modules/products";
import { withdrawalRouter } from "@rechop/server/modules/withdrawals";
import { loggerPlugin } from "@rechop/server/plugins/logger.plugin";
import { eq } from "drizzle-orm";
import { Elysia } from "elysia";
import { initLogger } from "evlog";

import {
  fulfillmentTable,
  localeTable,
  userTable,
  withdrawalTable,
} from "../drizzle/schema";
import { priced, spiceWorldStoreId, testDb } from "./setup";
import { sentEmails, unreachable } from "./utils/auth-services";
import { foreignProduct } from "./utils/foreign";
import {
  createMerchantOrder,
  createSession,
  createSessionCookie,
  createTestOrder,
  createTestUser,
  createTestVariant,
  delivery,
  expectDefined,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  payOrder,
  randomLowerString,
  refundEvent,
  shopOrigin,
  shopperAt,
  translated,
  waitFor,
} from "./utils/helper";
import { serveDomains, serveLocales } from "./utils/stores";

const DAY = 86_400_000;
const cumin = `${import.meta.dir}/public/cumin.webp`;
await mockUtapi();
const logged: Record<string, unknown>[] = [];

const headers = { cookie: await createSessionCookie(testDb) };
const { orders } = treaty(ordersRouter, { headers });
const { withdrawals } = treaty(withdrawalRouter, { headers });

const anyEmail = () => `${randomLowerString(14)}@example.com`;

const declare = async (
  body: {
    email: string;
    items?: { orderItemId: string; quantity: number }[];
    name?: string;
    orderNumber: number;
  },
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

const paidFor = async (items: { quantity: number; variantId: string }[]) => {
  const { cookie, email, userId } = await createSession(testDb, "customer");
  const shopper = await shopperAt(
    { cookie, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
    spiceWorldStoreId,
  );
  const { data, error } = await shopper.order({ items, delivery });
  expect(error).toBeNull();
  expectDefined(data);
  await payOrder(data.order);
  return { cookie, email, order: data.order, userId };
};

const mixedOrder = async () => {
  const [pepper, salt] = await Promise.all([
    createTestVariant(testDb, { stock: 5 }),
    createTestVariant(testDb, { stock: 5 }),
  ]);
  const placed = await paidFor([
    { variantId: pepper.id, quantity: 3 },
    { variantId: salt.id, quantity: 1 },
  ]);
  const { items } = await read(placed.order.id);
  const lineOf = (variantId: string) => {
    const line = items.find((one) => one.variantId === variantId);
    expectDefined(line);
    return line;
  };
  return { ...placed, pepper: lineOf(pepper.id), salt: lineOf(salt.id) };
};

const merchantOrder = async () => {
  const { cookie, organizationId, variantId } = await foreignProduct();
  const order = await createMerchantOrder(testDb, {
    organizationId,
    userId: await createTestUser(testDb),
    variantId,
  });
  await payOrder(order);
  const { storeId } = order;
  await serveDomains(testDb, storeId, {
    add: [`${randomLowerString(10)}.example.com`],
  });
  return { cookie, order, organizationId, storeId };
};

const read = async (id: string) => {
  const { data, error } = await orders({ id }).get();
  expect(error).toBeNull();
  expectDefined(data);
  return data;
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
      "toute la commande",
    ]) {
      expect(receipt.html).toContain(text);
    }

    const [withdrawal, ...more] = (await read(order.id)).withdrawals;
    expect(more).toEqual([]);
    expect(withdrawal).toMatchObject({
      email,
      handledAt: null,
      items: [],
      name: "Camille Durand",
      notEmailed: false,
      open: true,
      orderId: order.id,
      receivedAt: data.receivedAt,
    });
    expectDefined(withdrawal);
    const days =
      (withdrawal.refundBy.getTime() - data.receivedAt.getTime()) / DAY;
    expect(days).toBeGreaterThan(13.9);
    expect(days).toBeLessThan(15.1);
  });

  test("refuses a withdrawal that matches no paid order: nothing is recorded, nothing is sent", async () => {
    const { email, order } = await paidOrder();
    const unpaid = await createTestOrder(
      testDb,
      await createTestUser(testDb),
      "CANCELLED",
    );
    const stranger = anyEmail();
    const refused = [
      await declare({ email, orderNumber: 999_999 }),
      await declare({ email: stranger, orderNumber: order.number }),
      await declare({ email: unpaid.buyerEmail, orderNumber: unpaid.number }),
    ];
    const [first] = refused;
    for (const { error, status } of refused) {
      expect(status).toBe(422);
      expect(error?.value).toMatchObject({
        code: "WITHDRAWAL_ORDER_NOT_FOUND",
      });
      expect(error?.value).toEqual(first?.error?.value);
    }
    await Bun.sleep(300);
    for (const to of [email, stranger, unpaid.buyerEmail]) {
      expect(receiptsTo(to)).toEqual([]);
      // biome-ignore lint/performance/noAwaitInLoops: three short reads
      expect(await rowsOf(to)).toEqual([]);
    }
    const corrected = await declare({ email, orderNumber: order.number });
    expect(corrected.status).toBe(201);
    expect((await read(order.id)).withdrawals).toHaveLength(1);
  });

  test("the customer chooses items and quantities of the order: the merchant and the receipt show them", async () => {
    const { email, order, pepper, salt } = await mixedOrder();
    const picked = [{ orderItemId: pepper.id, quantity: 2 }];
    const { error } = await declare({
      email,
      items: picked,
      orderNumber: order.number,
    });
    expect(error).toBeNull();
    expect((await read(order.id)).withdrawals).toMatchObject([
      { items: picked, open: true },
    ]);
    const { html } = await receiptTo(email);
    expect(html).toContain(`2 × ${pepper.productName}`);
    expect(html).not.toContain(salt.productName);
    expect(html).not.toContain("toute la commande");
  });

  test("a pack is one line, and the receipt says what it holds", async () => {
    const spice = await createTestVariant(testDb, { stock: 50 });
    const { data: pack, error } = await treaty(productsRouter, {
      headers,
    }).products.post({
      kind: "BUNDLE",
      translations: translated(`pack ${randomLowerString(8)}`),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(cumin) }],
      variants: [
        {
          prices: priced(1000),
          names: named("tasting box"),
          slots: [{ quantity: 3, options: [{ variantId: spice.id }] }],
        },
      ],
    });
    expect(error).toBeNull();
    const [variant] = pack?.variants ?? [];
    expectDefined(variant);
    const { email, order } = await paidFor([
      { variantId: variant.id, quantity: 2 },
    ]);
    const [line] = (await read(order.id)).items;
    expectDefined(line);
    const [content] = line.children;
    expectDefined(content);
    const inPack = await declare({
      email,
      items: [{ orderItemId: content.id, quantity: 1 }],
      orderNumber: order.number,
    });
    expect(inPack.error?.value).toMatchObject({
      code: "WITHDRAWAL_ITEM_NOT_FOUND",
    });
    await declare({
      email,
      items: [{ orderItemId: line.id, quantity: 1 }],
      orderNumber: order.number,
    });
    const { html } = await receiptTo(email);
    expect(html).toContain(`1 × ${line.productName} · tasting box (3 × `);
  });

  test("the same items in another order are one declaration, and every item in full is the whole order", async () => {
    const { email, order, pepper, salt } = await mixedOrder();
    const { number: orderNumber } = order;
    const some = [
      { orderItemId: pepper.id, quantity: 1 },
      { orderItemId: salt.id, quantity: 1 },
    ];
    await declare({ email, items: some, orderNumber });
    await declare({ email, items: some.toReversed(), orderNumber });
    await declare({ email, orderNumber });
    await declare({
      email,
      items: [
        { orderItemId: salt.id, quantity: 1 },
        { orderItemId: pepper.id, quantity: 3 },
      ],
      orderNumber,
    });
    const { withdrawals: recorded } = await read(order.id);
    expect(recorded).toHaveLength(2);
    expect(recorded[0]?.items).toHaveLength(2);
    expect(recorded[0]?.items).toEqual(expect.arrayContaining(some));
    expect(recorded[1]?.items).toEqual([]);
  });

  test("refuses items the order does not hold, or more than it holds: nothing is recorded", async () => {
    const [{ email, order, pepper, salt }, other] = await Promise.all([
      mixedOrder(),
      mixedOrder(),
    ]);
    const valid = { orderItemId: salt.id, quantity: 1 };
    const twice = { orderItemId: pepper.id, quantity: 2 };
    const refused = await Promise.all(
      [
        [valid, { orderItemId: other.pepper.id, quantity: 1 }],
        [valid, { orderItemId: pepper.id, quantity: 4 }],
        [twice, twice],
      ].map((items) => declare({ email, items, orderNumber: order.number })),
    );
    expect(refused.map(({ error }) => error)).toMatchObject(
      [other.pepper.id, pepper.id, pepper.id].map((id) => ({
        status: 422,
        value: { code: "WITHDRAWAL_ITEM_NOT_FOUND", ids: [id] },
      })),
    );
    expect(await rowsOf(email)).toEqual([]);
  });

  test("the links typed in a declaration are broken in its receipt", async () => {
    const { email, order } = await paidOrder();
    await declare({
      email,
      name: "https://spam.example/win\u202E now@spam.example",
      orderNumber: order.number,
    });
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
    const again = await declare({ ...same, name: " Camille Durand " });
    expect(again.data).toMatchObject({
      receipt: "SENT_BEFORE",
      receivedAt: first.data?.receivedAt,
    });
    expect(await rowsOf(email)).toHaveLength(1);
    await declare({ ...same, name: "C. Durand" });
    await waitFor(() =>
      Promise.resolve(expect(receiptsTo(email)).toHaveLength(2)),
    );
    expect((await read(order.id)).withdrawals.map(({ name }) => name)).toEqual([
      "Camille Durand",
      "C. Durand",
    ]);
  });

  test("writes the receipt in the language of the page", async () => {
    const { order, organizationId, storeId } = await merchantOrder();
    await testDb.db.insert(localeTable).values({
      code: "en",
      enabled: true,
      organizationId,
      searchConfig: "english",
    });
    await serveLocales(testDb, storeId, ["en"]);
    const { error } = await declare(
      { email: order.buyerEmail, orderNumber: order.number },
      { locale: "en", storeId },
    );
    expect(error).toBeNull();
    const { html, subject } = await receiptTo(order.buyerEmail);
    expect(subject).toContain(`Your withdrawal, order #${order.number}`);
    expect(html).toContain("Paris time");
    expect(html).toContain("the whole order");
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
    await declare({ email, orderNumber: order.number });
    const [attached] = (await read(order.id)).withdrawals;
    expectDefined(attached);
    const mark = async (id: string, to: boolean) =>
      (await withdrawals({ id }).patch({ handled: to })).data;
    const handled = await mark(attached.id, true);
    expect(handled).toMatchObject({ handledAt: expect.any(Date), open: false });
    expect(await mark(attached.id, true)).toEqual(handled);
    expect(await mark(attached.id, false)).toMatchObject({
      handledAt: null,
      open: true,
    });
  });

  test("a merchant never sees or marks the withdrawals of another, nor does another store take them", async () => {
    const { cookie, order, storeId } = await merchantOrder();
    const typed = { email: order.buyerEmail, orderNumber: order.number };
    expect((await declare(typed)).error?.value).toMatchObject({
      code: "WITHDRAWAL_ORDER_NOT_FOUND",
    });
    expect((await declare(typed, { storeId })).status).toBe(201);
    const { data } = await treaty(ordersRouter, { headers: { cookie } })
      .orders({ id: order.id })
      .get();
    expect(data?.withdrawals).toHaveLength(1);
    const [foreign] = data?.withdrawals ?? [];
    expectDefined(foreign);
    const { error } = await withdrawals({ id: foreign.id }).patch({
      handled: true,
    });
    expect(error).toMatchObject({
      status: 404,
      value: { code: "WITHDRAWAL_NOT_FOUND" },
    });
    const { error: signedOut } = await treaty(withdrawalRouter)
      .withdrawals({ id: foreign.id })
      .patch({ handled: true });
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
    await deliveredDaysAgo(30);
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

  test("the account exports the withdrawals of its orders, and leaves them once deleted", async () => {
    const { cookie, email, order, pepper, userId } = await mixedOrder();
    const items = [{ orderItemId: pepper.id, quantity: 1 }];
    await declare({ email, items, orderNumber: order.number });
    const { data } = await treaty(accountRouter, {
      headers: { cookie },
    }).account.export.get();
    expect(data?.merchants.flatMap((one) => one.orders)).toMatchObject([
      {
        number: order.number,
        withdrawals: [{ email, handledAt: null, items }],
      },
    ]);
    await testDb.db.delete(userTable).where(eq(userTable.id, userId));
    expect(await rowsOf(email)).toMatchObject([{ orderId: order.id }]);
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
      await Promise.all(Array.from({ length: 7 }, () => sweepOrders()));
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
