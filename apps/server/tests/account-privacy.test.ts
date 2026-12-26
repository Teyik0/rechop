import { afterAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { accountRouter } from "@rechop/server/modules/account";
import { customerRouter } from "@rechop/server/modules/customers";
import { ordersRouter } from "@rechop/server/modules/orders";
import { auth, authHandler } from "@rechop/server/plugins/auth.plugin";
import { eq, inArray, sql } from "drizzle-orm";
import { initLogger } from "evlog";

import {
  accountTable,
  cartItemTable,
  customerTable,
  invitationTable,
  memberTable,
  orderTable,
  sessionTable,
  storeOrderCounterTable,
  userTable,
} from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import { lastEmailTo, sentEmails } from "./utils/auth-services";
import { foreignProduct } from "./utils/foreign";
import {
  createMember,
  createMerchantOrder,
  createSession,
  createSessionCookie,
  createTestOrder,
  createTestStock,
  createTestVariant,
  customerIdOf,
  delivery,
  expectDefined,
  expireOrder,
  LOCALE,
  mockStripe,
  mockUtapi,
  runBlocked,
  sheetOf,
  shopOrigin,
  shopperAt,
  waitFor,
} from "./utils/helper";
import { postPack } from "./utils/parcels";

await mockUtapi();
const stripe = await mockStripe();
const logged: Record<string, unknown>[] = [];
initLogger({
  silent: true,
  drain: ({ event }) => {
    if (event.action === "account_deleted") {
      logged.push(event);
    }
  },
});
afterAll(() => initLogger({ enabled: false }));
afterAll(() => stripe.restore());

const relay = {
  network: "MONDIAL_RELAY" as const,
  code: "012345",
  name: "LOCKER 24/7 BELLECOUR",
  address: {
    line1: "14 PLACE BELLECOUR",
    postalCode: "69002",
    city: "LYON",
    country: "FR",
  },
  position: { latitude: 45.76, longitude: 4.83 },
  recipient: {
    firstName: "Jeanne",
    lastName: "Martin",
    phone: "+33612345678",
  },
};

const sendToRelay = (...orders: { id: string }[]) =>
  testDb.db
    .update(orderTable)
    .set({ delivery: "RELAY", relay, shippingAddress: null })
    .where(
      inArray(
        orderTable.id,
        orders.map(({ id }) => id),
      ),
    );

const LINK = /href="(?<link>[^"]*\/account\/delete\?token=[^"]+)"/u;

const deleteUser = (
  cookie: string,
  body: { token?: string } = {},
  headers: Record<string, string> = {},
) =>
  authHandler(
    new Request("http://api.internal/api/auth/delete-user", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie,
        origin: shopOrigin,
        [PUBLIC_ORIGIN_HEADER]: shopOrigin,
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );

const askedToken = async (
  { cookie, email }: { cookie: string; email: string },
  headers?: Record<string, string>,
) => {
  const response = await deleteUser(cookie, {}, headers);
  expect(response.status).toBe(200);
  const link = lastEmailTo(email)?.html.match(LINK)?.groups?.link;
  expectDefined(link);
  const url = new URL(link);
  expect(url.origin).toBe(shopOrigin);
  const token = url.searchParams.get("token");
  expectDefined(token);
  return token;
};

const usersLeft = (userId: string) =>
  testDb.db.$count(userTable, eq(userTable.id, userId));

const orderRow = async (id: string) => {
  const [order] = await testDb.db
    .select({
      buyerEmail: orderTable.buyerEmail,
      buyerName: orderTable.buyerName,
      customerId: orderTable.customerId,
      relay: orderTable.relay,
      shippingAddress: orderTable.shippingAddress,
    })
    .from(orderTable)
    .where(eq(orderTable.id, id));
  expectDefined(order);
  return order;
};

const fillCart = async (cookie: string) => {
  const variant = await createTestVariant(testDb, { stock: 10 });
  const { cart } = await shopperAt(
    { cookie, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
    spiceWorldStoreId,
  );
  const { error } = await cart.patch(
    { items: { add: [{ variantId: variant.id, quantity: 2 }] } },
    { query: { locale: LOCALE } },
  );
  expect(error).toBeNull();
  return variant;
};

describe("account deletion", () => {
  test("deletes the account, its sessions and its carts, and keeps the paid order at the merchant", async () => {
    const customer = await createSession(testDb, "customer");
    const { userId, email, cookie } = customer;
    await fillCart(cookie);
    const [paid, unpaid] = await Promise.all([
      createTestOrder(testDb, userId, "PAID"),
      createTestOrder(testDb, userId, "CANCELLED"),
    ]);
    const token = await askedToken(customer);
    expect(await usersLeft(userId)).toBe(1);

    const confirmed = await deleteUser(cookie, { token });

    expect(confirmed.status).toBe(200);
    const customerId = sheetOf(await orderRow(paid.id));
    expect(
      await Promise.all([
        usersLeft(userId),
        testDb.db.$count(sessionTable, eq(sessionTable.userId, userId)),
        testDb.db.$count(accountTable, eq(accountTable.userId, userId)),
        testDb.db.$count(
          cartItemTable,
          eq(cartItemTable.customerId, customerId),
        ),
      ]),
    ).toEqual([0, 0, 0, 0]);
    expect(
      await testDb.db
        .select({ userId: customerTable.userId })
        .from(customerTable)
        .where(eq(customerTable.id, customerId)),
    ).toEqual([{ userId: null }]);
    expect(await orderRow(unpaid.id)).toEqual({
      buyerEmail: "",
      buyerName: "",
      customerId,
      relay: null,
      shippingAddress: null,
    });

    const headers = { cookie: await createSessionCookie(testDb) };
    const [order, sheet] = await Promise.all([
      treaty(ordersRouter, { headers }).orders({ id: paid.id }).get(),
      treaty(customerRouter, { headers }).customers({ id: customerId }).get(),
    ]);
    expect(order.data).toMatchObject({
      status: "PAID",
      customer: { name: "customer", email },
      delivery: { method: "HOME", address: paid.shippingAddress },
    });
    expect(sheet.data).toMatchObject({ name: null, email: null });

    const signIn = await auth.api.signInEmail({
      body: { email, password: "password" },
      asResponse: true,
    });
    expect(signIn.status).toBe(401);
    const { error } = await treaty(accountRouter, {
      headers: { cookie },
    }).account.export.get();
    expect(error).toMatchObject({ status: 401 });
  });

  test("keeps who collects a relay order that was paid, and erases them from one never paid", async () => {
    const customer = await createSession(testDb, "customer");
    const { userId, cookie } = customer;
    const [paid, unpaid] = await Promise.all([
      createTestOrder(testDb, userId, "PAID"),
      createTestOrder(testDb, userId, "CANCELLED"),
    ]);
    await sendToRelay(paid, unpaid);
    const token = await askedToken(customer);

    expect((await deleteUser(cookie, { token })).status).toBe(200);

    const headers = { cookie: await createSessionCookie(testDb) };
    const deliveryOf = async (id: string) => {
      const { data } = await treaty(ordersRouter, { headers })
        .orders({ id })
        .get();
      return data?.delivery;
    };
    expect(await deliveryOf(paid.id)).toEqual({ method: "RELAY", ...relay });
    expect(await deliveryOf(unpaid.id)).toEqual({
      method: "RELAY",
      ...relay,
      recipient: null,
    });
  });

  test("refuses the checkout that was running when the account went, and orders nothing", async () => {
    const { userId, cookie } = await createSession(testDb, "customer");
    await fillCart(cookie);
    const customerId = await customerIdOf(testDb, userId);
    const { checkout } = await shopperAt(
      { cookie, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
      spiceWorldStoreId,
    );

    const { error } = await runBlocked(
      testDb,
      (tx) => tx.delete(userTable).where(eq(userTable.id, userId)),
      () => checkout.post({ delivery }, { query: { locale: LOCALE } }),
      () => Promise.resolve(),
    );

    expect(error).toMatchObject({ status: 409, value: { code: "BUYER_GONE" } });
    expect(
      await testDb.db.$count(orderTable, eq(orderTable.customerId, customerId)),
    ).toBe(0);
  });

  test.serial(
    "waits for the checkout that places its order first, then refuses",
    async () => {
      const [customer, other] = await Promise.all([
        createSession(testDb, "customer"),
        createSession(testDb, "customer"),
      ]);
      const { userId, cookie } = customer;
      await fillCart(cookie);
      await createTestOrder(testDb, other.userId, "CANCELLED");
      const token = await askedToken(customer);
      const { checkout } = await shopperAt(
        { cookie, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
        spiceWorldStoreId,
      );
      const confirmed = Promise.withResolvers<Response>();

      const placed = await runBlocked(
        testDb,
        (tx) =>
          tx
            .select()
            .from(storeOrderCounterTable)
            .where(eq(storeOrderCounterTable.storeId, spiceWorldStoreId))
            .for("update"),
        () => checkout.post({ delivery }, { query: { locale: LOCALE } }),
        async () => {
          confirmed.resolve(deleteUser(cookie, { token }));
          await waitFor(async () => {
            const waiting = await testDb.db.execute(
              sql`select 1 from pg_stat_activity
              where wait_event_type = 'Lock' and datname = current_database()
                and query like '%from "Customer"%for update%'`,
            );
            expect(waiting.length).toBe(1);
          });
        },
      );

      expect(placed.status).toBe(201);
      const refused = await confirmed.promise;
      expect(refused.status).toBe(409);
      expect(await refused.json()).toMatchObject({
        code: "ORDER_AWAITING_PAYMENT",
      });
      expect(await usersLeft(userId)).toBe(1);
    },
  );

  test("an order left unpaid by an account already gone loses its buyer when it expires", async () => {
    const { userId } = await createSession(testDb, "customer");
    const order = await createTestOrder(testDb, userId);
    await testDb.db.delete(userTable).where(eq(userTable.id, userId));
    expect((await orderRow(order.id)).buyerName).toBe("customer");

    await expireOrder(order);

    expect(await orderRow(order.id)).toMatchObject({
      buyerEmail: "",
      buyerName: "",
      shippingAddress: null,
    });
  });

  test("an order cancelled while its account is deleted loses its buyer, whichever commits first", async () => {
    const [early, late] = await Promise.all([
      createSession(testDb, "customer"),
      createSession(testDb, "customer"),
    ]);
    const [cancelledFirst, deletedFirst] = await Promise.all([
      createTestOrder(testDb, early.userId, "PENDING", {
        shipping: "CANCELLED",
      }),
      createTestOrder(testDb, late.userId),
    ]);
    await sendToRelay(cancelledFirst, deletedFirst);

    await runBlocked(
      testDb,
      (tx) =>
        tx
          .update(orderTable)
          .set({ status: "CANCELLED" })
          .where(eq(orderTable.id, cancelledFirst.id)),
      () => testDb.db.delete(userTable).where(eq(userTable.id, early.userId)),
      () => Promise.resolve(),
    );
    await runBlocked(
      testDb,
      (tx) => tx.delete(userTable).where(eq(userTable.id, late.userId)),
      () => expireOrder(deletedFirst),
      () => Promise.resolve(),
    );

    const forgotten = {
      buyerEmail: "",
      buyerName: "",
      relay: { ...relay, recipient: null },
      shippingAddress: null,
    };
    expect(await orderRow(cancelledFirst.id)).toMatchObject(forgotten);
    expect(await orderRow(deletedFirst.id)).toMatchObject(forgotten);
  });

  test("logs each deletion once, with the id alone, and no refused one", async () => {
    const [shopper, refused] = await Promise.all([
      createSession(testDb, "customer"),
      createSession(testDb, "customer"),
    ]);
    await createTestOrder(testDb, refused.userId);
    const responses = [
      await deleteUser(refused.cookie),
      await deleteUser(shopper.cookie, { token: await askedToken(shopper) }),
    ];
    expect(responses.map(({ status }) => status)).toEqual([409, 200]);
    await Bun.sleep(50);

    const events = logged.filter(({ userId }) => userId === shopper.userId);
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(shopper.email);
    expect(logged.some(({ userId }) => userId === refused.userId)).toBe(false);
  });

  test("forgets the invitations sent to its address", async () => {
    const [customer, { organizationId, user }] = await Promise.all([
      createSession(testDb, "customer"),
      createMember(testDb),
    ]);
    const sent = eq(invitationTable.email, customer.email);
    await testDb.db.insert(invitationTable).values({
      id: crypto.randomUUID(),
      organizationId,
      email: customer.email,
      role: "member",
      status: "accepted",
      inviterId: user.id,
      expiresAt: new Date(),
      createdAt: new Date(),
    });
    const { data } = await treaty(accountRouter, {
      headers: { cookie: customer.cookie },
    }).account.export.get();
    expect(data?.invitations).toMatchObject([{ status: "accepted" }]);

    const token = await askedToken(customer);
    expect((await deleteUser(customer.cookie, { token })).status).toBe(200);

    expect(await testDb.db.$count(invitationTable, sent)).toBe(0);
  });

  test("writes the email in the reader's language and names the store", async () => {
    const [french, english] = await Promise.all([
      createSession(testDb, "customer"),
      createSession(testDb, "customer"),
    ]);
    await askedToken(french, { "accept-language": "fr" });
    await askedToken(english, { "accept-language": "en" });

    expect(lastEmailTo(french.email)?.subject).toEndWith(
      " - Confirmez la suppression de votre compte",
    );
    expect(lastEmailTo(english.email)?.subject).toEndWith(
      " - Confirm the deletion of your account",
    );
    expect(lastEmailTo(french.email)?.subject).not.toStartWith("Rechop");
  });

  test("refuses a member of a team, an only owner included, and one who joined since the email", async () => {
    const owner = await createMember(testDb);
    const joined = await createSession(testDb, "customer");
    const token = await askedToken(joined);
    await testDb.db.insert(memberTable).values({
      id: crypto.randomUUID(),
      organizationId: owner.organizationId,
      userId: joined.userId,
      role: "member",
      createdAt: new Date(),
    });

    const responses = await Promise.all([
      deleteUser(owner.cookie),
      deleteUser(joined.cookie, { token }),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(409);
    }
    expect(
      await Promise.all(responses.map((response) => response.json())),
    ).toEqual([
      expect.objectContaining({ code: "ACCOUNT_IN_TEAM" }),
      expect.objectContaining({ code: "ACCOUNT_IN_TEAM" }),
    ]);
    expect(sentEmails.some(({ to }) => to.includes(owner.user.email))).toBe(
      false,
    );
    expect(await usersLeft(owner.user.id)).toBe(1);
    expect(await usersLeft(joined.userId)).toBe(1);
  });

  test("refuses while an order awaits its payment, when asked and when confirmed, and the link still works once it expires", async () => {
    const [waiting, late] = await Promise.all([
      createSession(testDb, "customer"),
      createSession(testDb, "customer"),
    ]);
    const token = await askedToken(late);
    const [unpaid] = await Promise.all([
      createTestOrder(testDb, late.userId),
      createTestOrder(testDb, waiting.userId),
    ]);

    const responses = await Promise.all([
      deleteUser(waiting.cookie),
      deleteUser(late.cookie, { token }),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(409);
      // biome-ignore lint/performance/noAwaitInLoops: two bodies already received
      expect(await response.json()).toMatchObject({
        code: "ORDER_AWAITING_PAYMENT",
      });
    }
    expect(await usersLeft(waiting.userId)).toBe(1);
    expect(await usersLeft(late.userId)).toBe(1);

    await expireOrder(unpaid);
    expect((await deleteUser(late.cookie, { token })).status).toBe(200);
    expect(await usersLeft(late.userId)).toBe(0);
  });

  test("refuses the link of someone else, a made-up one and a signed-out browser", async () => {
    const [customer, other] = await Promise.all([
      createSession(testDb, "customer"),
      createSession(testDb, "customer"),
    ]);
    const token = await askedToken(customer);

    const statuses = [
      await deleteUser(customer.cookie, { token: "made-up" }),
      await deleteUser("", { token }),
      await deleteUser(other.cookie, { token }),
    ].map(({ status }) => status);

    expect(statuses).toEqual([404, 401, 404]);
    expect(await usersLeft(customer.userId)).toBe(1);
    expect(await usersLeft(other.userId)).toBe(1);
  });

  test("two confirmations at once delete the account once", async () => {
    const customer = await createSession(testDb, "customer");
    const token = await askedToken(customer);

    const responses = await Promise.all([
      deleteUser(customer.cookie, { token }),
      deleteUser(customer.cookie, { token }),
    ]);

    const statuses = responses.map(({ status }) => status).sort();
    expect(statuses[0]).toBe(200);
    expect(statuses[1]).toBeGreaterThanOrEqual(400);
    expect(statuses[1]).toBeLessThan(500);
    expect(await usersLeft(customer.userId)).toBe(0);
  });

  test("waits for a member being added, then refuses", async () => {
    const [customer, { organizationId }] = await Promise.all([
      createSession(testDb, "customer"),
      createMember(testDb),
    ]);
    const token = await askedToken(customer);

    const response = await runBlocked(
      testDb,
      (tx) =>
        tx.insert(memberTable).values({
          id: crypto.randomUUID(),
          organizationId,
          userId: customer.userId,
          role: "member",
          createdAt: new Date(),
        }),
      () => deleteUser(customer.cookie, { token }),
      () => Promise.resolve(),
    );

    expect(response.status).toBe(409);
    expect(await usersLeft(customer.userId)).toBe(1);
  });

  test("closes the raw link of Better Auth", async () => {
    const customer = await createSession(testDb, "customer");
    const token = await askedToken(customer);
    const response = await authHandler(
      new Request(
        `http://api.internal/api/auth/delete-user/callback?token=${token}`,
        { headers: { cookie: customer.cookie, origin: shopOrigin } },
      ),
    );

    expect(response.status).toBe(404);
    expect(await usersLeft(customer.userId)).toBe(1);
  });
});

describe("account export", () => {
  test("gives a customer all that two merchants hold on them, and nothing of another customer", async () => {
    const [customer, other, foreign] = await Promise.all([
      createSession(testDb, "customer"),
      createSession(testDb, "customer"),
      foreignProduct(undefined, 5),
    ]);
    const variant = await fillCart(customer.cookie);
    await fillCart(other.cookie);
    const elsewhere = (userId: string) =>
      createMerchantOrder(testDb, {
        organizationId: foreign.organizationId,
        userId,
        variantId: foreign.variantId,
      });
    const own = [
      await createTestOrder(testDb, customer.userId, "PAID"),
      await createTestOrder(testDb, customer.userId, "CANCELLED"),
      await elsewhere(customer.userId),
    ];
    const strangers = [
      await createTestOrder(testDb, other.userId, "PAID"),
      await elsewhere(other.userId),
    ];

    const { data, error, response } = await treaty(accountRouter, {
      headers: { cookie: customer.cookie },
    }).account.export.get();

    expect(error).toBeNull();
    expectDefined(data);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(response.headers.get("content-disposition")).toBe(
      'attachment; filename="account-data.json"',
    );
    expect(data.account).toMatchObject({
      id: customer.userId,
      email: customer.email,
    });
    expect(data.sessions).toHaveLength(1);
    expect(data.signInMethods).toHaveLength(1);
    expect(data.merchants).toHaveLength(2);
    expect(
      data.merchants.flatMap(({ orders }) => orders.map(({ id }) => id)).sort(),
    ).toEqual(own.map(({ id }) => id).sort());
    const carts = data.merchants.flatMap((merchant) => merchant.carts);
    expect(carts).toMatchObject([
      { items: [{ variantId: variant.id, quantity: 2, choices: [] }] },
    ]);
    expect(data.merchants.flatMap(({ orders }) => orders)).toEqual(
      own.map(() =>
        expect.objectContaining({
          buyer: { name: "customer", email: customer.email },
        }),
      ),
    );

    const text = JSON.stringify(data);
    const strangerRows = await testDb.db
      .select({ id: customerTable.id })
      .from(customerTable)
      .where(inArray(customerTable.userId, [other.userId]));
    expect(strangerRows).toHaveLength(2);
    for (const secret of [
      other.userId,
      other.email,
      ...strangers.map(({ id }) => id),
      ...strangerRows.map(({ id }) => id),
    ]) {
      expect(text).not.toContain(secret);
    }
    expect(text).not.toContain("password");
    expect(text).not.toContain("cs_test_");
  });

  test("gives the point a relay order goes to, with who collects it", async () => {
    const { userId, cookie } = await createSession(testDb, "customer");
    await sendToRelay(await createTestOrder(testDb, userId, "PAID"));

    const { data } = await treaty(accountRouter, {
      headers: { cookie },
    }).account.export.get();

    expect(data?.merchants.flatMap(({ orders }) => orders)).toMatchObject([
      { delivery: { method: "RELAY", ...relay } },
    ]);
  });

  test("names what a customer chose in a pack, a variant or a stock", async () => {
    const [customer, first, second, box, bag] = await Promise.all([
      createSession(testDb, "customer"),
      createTestVariant(testDb, { stock: 20 }),
      createTestVariant(testDb, { stock: 20 }),
      createTestStock(testDb, { onHand: 20 }),
      createTestStock(testDb, { onHand: 20 }),
    ]);
    const pack = await postPack([
      {
        quantity: 1,
        options: [{ variantId: first.id }, { variantId: second.id }],
      },
      {
        quantity: 1,
        options: [{ inventoryId: box.id }, { inventoryId: bag.id }],
      },
    ]);
    if (!("slots" in pack)) {
      throw new Error("Expected a pack");
    }
    const options = pack.slots.flatMap((slot) => slot.options);
    const chosen = options.filter(
      (option) =>
        ("variantId" in option && option.variantId === second.id) ||
        ("inventoryId" in option && option.inventoryId === bag.id),
    );
    expect(chosen).toHaveLength(2);
    const { cart } = await shopperAt(
      { cookie: customer.cookie, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
      spiceWorldStoreId,
    );
    const added = await cart.patch(
      {
        items: {
          add: [
            {
              variantId: pack.id,
              quantity: 1,
              selections: chosen.map(({ id }) => ({
                optionId: id,
                quantity: 1,
              })),
            },
          ],
        },
      },
      { query: { locale: LOCALE } },
    );
    expect(added.error).toBeNull();

    const { data } = await treaty(accountRouter, {
      headers: { cookie: customer.cookie },
    }).account.export.get();

    const [item] = data?.merchants[0]?.carts[0]?.items ?? [];
    expect(item?.choices).toHaveLength(2);
    expect(item?.choices).toEqual(
      expect.arrayContaining([
        {
          variantId: second.id,
          productName: expect.any(String),
          quantity: 1,
        },
        { variantId: null, productName: bag.name, quantity: 1 },
      ]),
    );
  });

  test("answers a new account without a merchant, and refuses a signed-out reader", async () => {
    const { cookie } = await createSession(testDb, "customer");
    const [mine, signedOut] = await Promise.all([
      treaty(accountRouter, { headers: { cookie } }).account.export.get(),
      treaty(accountRouter).account.export.get(),
    ]);

    expect(mine.data).toMatchObject({ merchants: [], apps: [], passkeys: [] });
    expect(signedOut.error).toMatchObject({ status: 401 });
  });
});
