import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { env } from "@rechop/server/lib/env";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { categoryRouter } from "@rechop/server/modules/categories";
import { customerRouter } from "@rechop/server/modules/customers";
import type * as CustomerModel from "@rechop/server/modules/customers/model";
import { ordersRouter } from "@rechop/server/modules/orders";
import { productsRouter } from "@rechop/server/modules/products";
import { SKIP_MAX } from "@rechop/server/modules/shared";
import { authHandler } from "@rechop/server/plugins/auth.plugin";
import { eq, sql } from "drizzle-orm";

import {
  cartTable,
  customerTable,
  productVariantTable,
  userTable,
} from "../drizzle/schema";
import { testDb } from "./setup";
import {
  createMember,
  createSession,
  createSessionCookie,
  createShop,
  createShopper,
  createTestOrder,
  createTestVariant,
  expectDefined,
  expectSingle,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  ownStock,
  randomLowerString,
  runBlocked,
  shippingAddress,
  stockOf,
  translated,
  waitFor,
} from "./utils/helper";
import { serveDomains } from "./utils/stores";

const stripe = await mockStripe();
await mockUtapi();
const image = `${import.meta.dir}/public/cumin.webp`;

const cookie = await createSessionCookie(testDb);
const api = treaty(customerRouter, { headers: { cookie } });
const admin = await createSession(testDb, "member", { role: "admin" });

let caller = 0;
const removeAccount = async (userId: string) => {
  caller += 1;
  const response = await authHandler(
    new Request(`${env.BETTER_AUTH_URL}/api/auth/admin/remove-user`, {
      method: "POST",
      headers: {
        cookie: admin.cookie,
        "content-type": "application/json",
        origin: env.DASHBOARD_URL,
        "cf-connecting-ip": `198.19.${Math.floor(caller / 250)}.${(caller % 250) + 1}`,
      },
      body: JSON.stringify({ userId }),
    }),
  );
  expect(response.status).toBe(200);
};
const orders = treaty(ordersRouter, { headers: { cookie } });
const query = { query: { locale: LOCALE } };

const insertCustomers = async (
  tag: string,
  users: Partial<typeof userTable.$inferInsert>[],
) => {
  const inserted = await testDb.db
    .insert(userTable)
    .values(
      users.map((user, index) => {
        const id = crypto.randomUUID();
        return {
          id,
          name: `${tag} ${index}`,
          email: `${id}@example.com`,
          ...user,
        };
      }),
    )
    .returning();
  await testDb.db.insert(customerTable).values(
    inserted.map(({ id, createdAt }) => ({
      id: Bun.randomUUIDv7(),
      userId: id,
      organizationId: testDb.shopOrganizationId,
      createdAt,
    })),
  );
  return inserted;
};

const sheetsOf = async (userId: string) =>
  await testDb.db
    .select({ id: customerTable.id })
    .from(customerTable)
    .where(eq(customerTable.userId, userId));

const emailOf = async (userId: string) => {
  const [user] = await testDb.db
    .select({ email: userTable.email })
    .from(userTable)
    .where(eq(userTable.id, userId));
  expectDefined(user);
  return user.email;
};

describe.concurrent("customer sheets", () => {
  test("opens a sheet at the first cart write, not on a read nor a refused write", async () => {
    const [shopper, variant] = await Promise.all([
      createShopper(testDb),
      createTestVariant(testDb, { stock: 1 }),
    ]);
    const read = await shopper.cart.get(query);
    expect(read.error).toBeNull();
    const refused = await shopper.cart.patch(
      { items: { add: [{ variantId: variant.id, quantity: 2 }] } },
      query,
    );
    expect(refused.error?.status).toBe(409);
    const ghost = Bun.randomUUIDv7();
    const noops = await Promise.all([
      shopper.cart.patch({}, query),
      shopper.cart.patch({ discountCode: null }, query),
      shopper.cart.patch({ items: { remove: [ghost] } }, query),
    ]);
    expect(noops.map(({ status }) => status)).toEqual([200, 200, 422]);
    expect(await sheetsOf(shopper.userId)).toEqual([]);

    const added = await shopper.cart.patch(
      { items: { add: [{ variantId: variant.id, quantity: 1 }] } },
      query,
    );
    expect(added.error).toBeNull();
    const [sheet] = await sheetsOf(shopper.userId);
    expectDefined(sheet);
    const { data, error } = await api.customers.get({
      query: { search: await emailOf(shopper.userId) },
    });
    expect(error).toBeNull();
    expect(data).toEqual([
      {
        id: sheet.id,
        name: "customer",
        email: await emailOf(shopper.userId),
        image: null,
        createdAt: expect.any(Date),
        ordersCount: 0,
        totalSpent: [],
        lastOrderAt: null,
      },
    ]);
  });

  test("opens one sheet when the first cart writes race", async () => {
    const [shopper, cumin, paprika] = await Promise.all([
      createShopper(testDb),
      createTestVariant(testDb),
      createTestVariant(testDb),
    ]);
    const written = await Promise.all(
      [cumin, paprika].map(
        async ({ id }) =>
          await shopper.cart.patch(
            { items: { add: [{ variantId: id, quantity: 1 }] } },
            query,
          ),
      ),
    );
    expect(written.map(({ error }) => error)).toEqual([null, null]);
    expect(await sheetsOf(shopper.userId)).toHaveLength(1);
  });

  test("gives a shopper who fills a cart at two merchants one sheet at each, seen only there", async () => {
    const [shopper, foreign, ours] = await Promise.all([
      createShopper(testDb),
      createMember(testDb),
      createTestVariant(testDb),
    ]);
    const headers = { headers: { cookie: foreign.cookie } };
    const shop = await createShop(foreign.cookie);
    const { data: category } = await treaty(
      categoryRouter,
      headers,
    ).categories.post({
      translations: named(`épices ${randomLowerString(8)}`),
      file: file(image),
    });
    expectDefined(category);
    const { data: product } = await treaty(
      productsRouter,
      headers,
    ).products.post({
      translations: translated(`cumin ${randomLowerString(8)}`),
      status: "PUBLISHED",
      categoryId: category.id,
      ...ownStock([
        {
          prices: [{ storeId: shop.id, amount: 500 }],
          sku: crypto.randomUUID(),
          inventory: { quantity: 1 },
          attributeValueIds: [],
        },
      ]),
      images: [{ position: 0, file: file(image) }],
    });
    expectSingle(product);
    const [theirs] = product.variants;
    expectDefined(theirs);
    const host = `${shop.handle}.example.com`;
    await serveDomains(testDb, shop.id, { add: [host] });
    const there = await shopper.shopAt(originOf(host), shop.id);
    const add = (variantId: string) => ({
      items: { add: [{ variantId, quantity: 1 }] },
    });
    const [here, away] = await Promise.all([
      shopper.cart.patch(add(ours.id), query),
      there.cart.patch(add(theirs.id), query),
    ]);
    expect(here.data?.lines.map(({ variantId }) => variantId)).toEqual([
      ours.id,
    ]);
    expect(away.data?.lines.map(({ variantId }) => variantId)).toEqual([
      theirs.id,
    ]);

    const search = await emailOf(shopper.userId);
    const foreignApi = treaty(customerRouter, headers);
    const [mine, theirsListed] = await Promise.all([
      api.customers.get({ query: { search } }),
      foreignApi.customers.get({ query: { search } }),
    ]);
    expect(mine.data).toHaveLength(1);
    expect(theirsListed.data).toHaveLength(1);
    const [sheet] = mine.data ?? [];
    const [foreignSheet] = theirsListed.data ?? [];
    expectDefined(sheet);
    expectDefined(foreignSheet);
    expect(sheet.id).not.toBe(foreignSheet.id);
    const crossed = await Promise.all([
      foreignApi.customers({ id: sheet.id }).get(),
      api.customers({ id: foreignSheet.id }).get(),
    ]);
    expect(crossed.map(({ status }) => status)).toEqual([404, 404]);
  });

  test("keeps the sheet of a deleted account without name or email, its orders with theirs, and drops its carts", async () => {
    const tag = randomLowerString();
    const [user] = await insertCustomers(tag, [{}]);
    expectDefined(user);
    const order = await createTestOrder(testDb, user.id, "PAID");
    await testDb.db.insert(cartTable).values({
      storeId: order.storeId,
      customerId: order.customerId,
      organizationId: testDb.shopOrganizationId,
    });
    await removeAccount(user.id);
    expect(
      await testDb.db
        .select()
        .from(cartTable)
        .where(eq(cartTable.customerId, order.customerId)),
    ).toEqual([]);

    const sheet = await api.customers({ id: order.customerId }).get();
    expect(sheet.data).toMatchObject({
      id: order.customerId,
      name: null,
      email: null,
      ordersCount: 1,
      totalSpent: [{ currency: "EUR", amount: order.totalAmount, orders: 1 }],
    });
    const listed = await orders.orders.get({
      query: { customerId: order.customerId },
    });
    expect(listed.data).toEqual([
      expect.objectContaining({
        id: order.id,
        customer: {
          id: order.customerId,
          name: user.name,
          email: user.email,
        },
      }),
    ]);
    const found = await orders.orders.get({ query: { q: user.email } });
    expect(found.data?.map(({ id }) => id)).toEqual([order.id]);
  });

  test("writes no cart for a PATCH that changes nothing on a sheet that has none", async () => {
    const [shopper, cumin] = await Promise.all([
      createShopper(testDb),
      createTestVariant(testDb),
    ]);
    const first = await shopper.cart.patch(
      { items: { add: [{ variantId: cumin.id, quantity: 1 }] } },
      query,
    );
    expect(first.error).toBeNull();
    const [sheet] = await sheetsOf(shopper.userId);
    expectDefined(sheet);
    const cartsOfSheet = () =>
      testDb.db
        .select()
        .from(cartTable)
        .where(eq(cartTable.customerId, sheet.id));
    await testDb.db.delete(cartTable).where(eq(cartTable.customerId, sheet.id));

    const calls = await Promise.all([
      shopper.cart.patch({}, query),
      shopper.cart.patch({ items: {} }, query),
      shopper.cart.patch({ discountCode: null }, query),
    ]);
    expect(calls.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(calls[0].data).toMatchObject({ lines: [] });
    expect(await cartsOfSheet()).toEqual([]);
  });

  test("opens no sheet and writes no cart for a merge whose every line is skipped", async () => {
    const shopper = await createShopper(testDb);
    const missing = Bun.randomUUIDv7();

    const merged = await shopper.cart.merge.post(
      { items: [{ variantId: missing, quantity: 1 }] },
      query,
    );
    expect(merged.error).toBeNull();
    expect(merged.data).toMatchObject({
      cart: { lines: [] },
      skipped: [missing],
    });
    expect(await sheetsOf(shopper.userId)).toEqual([]);
  });

  test("drops the cart of a write that holds the sheet while its account is deleted", async () => {
    const [shopper, cumin, paprika] = await Promise.all([
      createShopper(testDb),
      createTestVariant(testDb),
      createTestVariant(testDb),
    ]);
    const first = await shopper.cart.patch(
      { items: { add: [{ variantId: cumin.id, quantity: 1 }] } },
      query,
    );
    expect(first.error).toBeNull();
    const [sheet] = await sheetsOf(shopper.userId);
    expectDefined(sheet);
    let deleted: Promise<unknown> | undefined;
    let settled = false;
    const patched = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: productVariantTable.id })
          .from(productVariantTable)
          .where(eq(productVariantTable.id, paprika.id))
          .for("update"),
      () =>
        shopper.cart.patch(
          { items: { add: [{ variantId: paprika.id, quantity: 1 }] } },
          query,
        ),
      async () => {
        deleted = (async () => {
          await removeAccount(shopper.userId);
          settled = true;
        })();
        await waitFor(async () => {
          const waiting = await testDb.db.execute(
            sql`select 1 from pg_stat_activity where wait_event_type = 'Lock' and query ilike 'delete from "user"%'`,
          );
          expect(settled || waiting.length > 0).toBe(true);
        });
      },
    );
    await deleted;
    expect(patched.error).toBeNull();
    expect(
      await testDb.db
        .select()
        .from(cartTable)
        .where(eq(cartTable.customerId, sheet.id)),
    ).toEqual([]);
  });

  test("keeps the order of a checkout whose account is deleted while it runs", async () => {
    const shopper = await createShopper(testDb);
    const variant = await createTestVariant(testDb, { stock: 3 });
    const filled = await shopper.cart.patch(
      { items: { add: [{ variantId: variant.id, quantity: 1 }] } },
      query,
    );
    expect(filled.error).toBeNull();
    const [sheet] = await sheetsOf(shopper.userId);
    expectDefined(sheet);
    const email = await emailOf(shopper.userId);
    const [placed] = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: customerTable.id })
          .from(customerTable)
          .where(eq(customerTable.id, sheet.id))
          .for("update"),
      () =>
        Promise.all([
          shopper.checkout.post({ shippingAddress }, query),
          removeAccount(shopper.userId),
        ]),
      async () => {
        await waitFor(async () => {
          const waiting = await testDb.db.execute(
            sql`select distinct query like 'delete%' from pg_stat_activity
              where wait_event_type = 'Lock' and datname = current_database()
                and query similar to '(delete from "user"|insert into "Order"|select "id" from "Customer")%'`,
          );
          expect(waiting.length).toBe(2);
        });
      },
    );
    expect(placed.status).toBe(201);
    expectDefined(placed.data);
    const listed = await orders.orders.get({
      query: { customerId: sheet.id },
    });
    expect(listed.data).toEqual([
      expect.objectContaining({
        id: placed.data.order.id,
        status: "PENDING",
        customer: { id: sheet.id, name: expect.any(String), email },
      }),
    ]);
    expect(await stockOf(testDb, variant.id)).toBe(2);
    expect(
      await testDb.db.$count(cartTable, eq(cartTable.customerId, sheet.id)),
    ).toBe(0);
  });

  test("an order keeps the name and email of its checkout once the account changes, the next one takes the new ones", async () => {
    const shopper = await createShopper(testDb);
    const variant = await createTestVariant(testDb, { stock: 3 });
    const place = async () => {
      const filled = await shopper.cart.patch(
        { items: { add: [{ variantId: variant.id, quantity: 1 }] } },
        query,
      );
      expect(filled.error).toBeNull();
      const { data } = await shopper.checkout.post({ shippingAddress }, query);
      expectDefined(data);
      return data.order.id;
    };
    const rename = async (tag: string) => {
      const account = { name: `Name ${tag}`, email: `${tag}@example.com` };
      await testDb.db
        .update(userTable)
        .set(account)
        .where(eq(userTable.id, shopper.userId));
      return account;
    };
    const buyerOf = async (id: string) =>
      (await orders.orders({ id }).get()).data?.customer;
    const [oldTag, newTag] = [randomLowerString(), randomLowerString()];
    const before = await rename(oldTag);
    const first = await place();
    const after = await rename(newTag);
    const second = await place();

    expect(await buyerOf(first)).toMatchObject(before);
    expect(await buyerOf(second)).toMatchObject(after);
    const prefilled = stripe.create.mock.calls.map(
      ([params]) => params?.customer_email,
    );
    expect(prefilled).toContain(before.email);
    expect(prefilled).toContain(after.email);
    const found = await Promise.all(
      [oldTag, `name ${newTag}`].map(
        async (q) => await orders.orders.get({ query: { q } }),
      ),
    );
    expect(found.map(({ data }) => data?.map(({ id }) => id))).toEqual([
      [first],
      [second],
    ]);
  });

  test("hides members and accounts that never shopped at the merchant", async () => {
    const [member, shopper] = await Promise.all([
      createMember(testDb),
      createShopper(testDb),
    ]);
    const results = await Promise.all(
      [member.user.email, await emailOf(shopper.userId)].map(
        async (search) => await api.customers.get({ query: { search } }),
      ),
    );
    expect(results.map(({ data }) => data)).toEqual([[], []]);
  });
});

describe.concurrent("customers routes", () => {
  test("returns the same customer from the list and getById, with their paid orders", async () => {
    const tag = randomLowerString();
    const [user] = await insertCustomers(tag, [{}]);
    expectDefined(user);
    const paid = await createTestOrder(testDb, user.id, "PAID");
    const delivered = await createTestOrder(testDb, user.id, "PAID", {
      shipping: "DELIVERED",
    });
    await createTestOrder(testDb, user.id, "CANCELLED");
    await createTestOrder(testDb, user.id, "REFUNDED");

    const [list, byId] = await Promise.all([
      api.customers.get({ query: { search: tag } }),
      api.customers({ id: paid.customerId }).get(),
    ]);
    expect(list.data).toEqual([byId.data as CustomerModel.customerResult]);
    expect(byId.data).toEqual({
      id: paid.customerId,
      name: user.name,
      email: user.email,
      image: null,
      createdAt: user.createdAt,
      ordersCount: 2,
      totalSpent: [
        {
          currency: "EUR",
          amount: paid.totalAmount + delivered.totalAmount,
          orders: 2,
        },
      ],
      lastOrderAt: delivered.createdAt,
    });
  });

  test("filters by paid orders and recent sheets, counting each dimension without its own filter", async () => {
    const tag = randomLowerString();
    const old = new Date(Date.now() - 60 * 86_400_000);
    const [buyer, fresh, idle, oldBuyer] = await insertCustomers(tag, [
      {},
      {},
      { createdAt: old },
      { createdAt: old },
    ]);
    expectDefined(buyer);
    expectDefined(fresh);
    expectDefined(idle);
    expectDefined(oldBuyer);
    await Promise.all([
      createTestOrder(testDb, buyer.id, "PAID"),
      createTestOrder(testDb, oldBuyer.id, "PAID"),
      createTestOrder(testDb, idle.id, "CANCELLED"),
    ]);

    const emails = (customers: { email: string | null }[] | null) =>
      customers?.map(({ email }) => email).sort();
    const [byOrders, byJoined, withOrders, recent] = await Promise.all([
      api.customers.get({ query: { search: tag, orders: "with" } }),
      api.customers.get({
        query: { search: tag, orders: "without", joined: "30d" },
      }),
      api.customers.facets.get({ query: { search: tag, orders: "with" } }),
      api.customers.facets.get({ query: { search: tag, joined: "30d" } }),
    ]);
    expect(emails(byOrders.data)).toEqual([buyer.email, oldBuyer.email].sort());
    expect(emails(byJoined.data)).toEqual([fresh.email]);
    expect(withOrders.data).toEqual({
      all: 4,
      orders: { with: 2, without: 2 },
      joined: 1,
    });
    expect(recent.data).toEqual({
      all: 4,
      orders: { with: 1, without: 1 },
      joined: 2,
    });
  });

  test("sorts by totals and dates, keeping customers without orders last", async () => {
    const tag = randomLowerString();
    const [big, small, none] = await insertCustomers(tag, [{}, {}, {}]);
    expectDefined(big);
    expectDefined(small);
    expectDefined(none);
    await Promise.all([
      createTestOrder(testDb, big.id, "PAID", {
        totalAmount: 9000,
        createdAt: new Date(2026, 0, 1),
      }),
      createTestOrder(testDb, small.id, "PAID", {
        totalAmount: 1000,
        createdAt: new Date(2026, 0, 2),
      }),
      createTestOrder(testDb, small.id, "PAID", {
        currency: "USD",
        totalAmount: 50_000,
        createdAt: new Date(2025, 0, 1),
      }),
    ]);
    const sorted = async (sort: Partial<CustomerModel.getQuery>) =>
      (await api.customers.get({ query: { search: tag, ...sort } })).data?.map(
        ({ email }) => email,
      );
    expect(
      await Promise.all([
        sorted({ sortBy: "totalSpent", sortDir: "desc", currency: "EUR" }),
        sorted({ sortBy: "totalSpent", sortDir: "asc", currency: "EUR" }),
        sorted({ sortBy: "ordersCount", sortDir: "desc" }),
        sorted({ sortBy: "lastOrderAt", sortDir: "desc" }),
        sorted({ sortBy: "lastOrderAt", sortDir: "asc" }),
        sorted({ sortBy: "name", sortDir: "desc" }),
      ]),
    ).toEqual([
      [big.email, small.email, none.email],
      [none.email, small.email, big.email],
      [small.email, big.email, none.email],
      [small.email, big.email, none.email],
      [big.email, small.email, none.email],
      [none.email, small.email, big.email],
    ]);
    const { error } = await api.customers.get({
      query: { search: tag, sortBy: "totalSpent" },
    });
    expect(error).toMatchObject({
      status: 422,
      value: { code: "SPENT_SORT_WITHOUT_CURRENCY" },
    });
  });

  test("pages newest first", async () => {
    const tag = randomLowerString();
    const users = await insertCustomers(
      tag,
      [3, 1, 2].map((day) => ({ createdAt: new Date(2026, 0, day) })),
    );
    const [first, second] = await Promise.all([
      api.customers.get({ query: { search: tag, skip: 0, take: 2 } }),
      api.customers.get({ query: { search: tag, skip: 2, take: 2 } }),
    ]);
    expect(
      [...(first.data ?? []), ...(second.data ?? [])].map(({ email }) => email),
    ).toEqual(
      users
        .toSorted((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map(({ email }) => email),
    );
  });

  test("searches by email, with wildcards matched literally", async () => {
    const tag = randomLowerString();
    const [user] = await insertCustomers(tag, [
      { name: "No Match", email: `${tag}_mail@example.com` },
    ]);
    expectDefined(user);
    const [byEmail, wildcard] = await Promise.all([
      api.customers.get({ query: { search: `${tag}_mail` } }),
      api.customers.get({ query: { search: `${tag}%` } }),
    ]);
    expect(byEmail.data?.map(({ email }) => email)).toEqual([user.email]);
    expect(wildcard.data).toEqual([]);
  });

  test("rejects invalid queries", async () => {
    const results = await Promise.all([
      api.customers.get({ query: { search: "" } }),
      api.customers.get({ query: { take: 0 } }),
      api.customers.get({ query: { take: 101 } }),
      api.customers.get({ query: { take: 1.5 } }),
      api.customers.get({ query: { skip: SKIP_MAX + 1 } }),
      api.customers.facets.get({ query: { search: "a".repeat(101) } }),
      api.customers.get({ query: { orders: "some" as "with" } }),
      api.customers.get({ query: { joined: "7d" as "30d" } }),
      api.customers.get({ query: { sortBy: "email" as "name" } }),
      api.customers.get({ query: { sortDir: "up" as "asc" } }),
      api.customers({ id: "not-a-uuid" }).get(),
    ]);
    expect(results.map(({ status }) => status)).toEqual(
      new Array(11).fill(422),
    );
  });

  test("returns CUSTOMER_NOT_FOUND for a missing customer", async () => {
    const { error } = await api.customers({ id: Bun.randomUUIDv7() }).get();
    expect(error).toMatchObject({
      status: 404,
      value: { code: "CUSTOMER_NOT_FOUND", detail: "Customer not found" },
    });
  });

  test.each([
    ["anonymous", 401],
    ["customer", 403],
  ] as const)("refuses %s requests", async (role, expected) => {
    const client = treaty(customerRouter, {
      headers:
        role === "customer"
          ? { cookie: await createSessionCookie(testDb, "customer") }
          : {},
    });
    const results = await Promise.all([
      client.customers.get({ query: {} }),
      client.customers.facets.get({ query: {} }),
      client.customers({ id: Bun.randomUUIDv7() }).get(),
    ]);
    expect(results.map(({ status }) => status)).toEqual([
      expected,
      expected,
      expected,
    ]);
  });
});
