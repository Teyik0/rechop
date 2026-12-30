import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { categoryRouter } from "@rechop/server/modules/categories";
import { SKIP_MAX } from "@rechop/server/modules/constants";
import { customerRouter } from "@rechop/server/modules/customers";
import type * as CustomerModel from "@rechop/server/modules/customers/model";
import { ordersRouter } from "@rechop/server/modules/orders";
import { productsRouter } from "@rechop/server/modules/products";
import { eq, sql } from "drizzle-orm";

import {
  cartTable,
  customerCodeTable,
  customerTable,
  productVariantTable,
} from "../drizzle/schema";
import { testDb } from "./setup";
import { otherMerchant } from "./utils/customers";
import {
  BUYER_NAME,
  buyerEmail,
  createMember,
  createSessionCookie,
  createShop,
  createTestOrder,
  createTestVariant,
  delivery,
  expectDefined,
  expectSingle,
  file,
  inTurn,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  newBuyer,
  ownStock,
  randomLowerString,
  runBlocked,
  translated,
  waitFor,
} from "./utils/helper";
import type { Shopper } from "./utils/shoppers";
import { createShopper, signInShopper } from "./utils/shoppers";
import { serveDomains } from "./utils/stores";

const stripe = await mockStripe();
await mockUtapi();
const image = `${import.meta.dir}/public/cumin.webp`;

const cookie = await createSessionCookie(testDb);
const api = treaty(customerRouter, { headers: { cookie } });
const orders = treaty(ordersRouter, { headers: { cookie } });
const query = { query: { locale: LOCALE } };

const insertCustomers = async (
  tag: string,
  sheets: Partial<typeof customerTable.$inferInsert>[],
) => {
  const inserted = await testDb.db
    .insert(customerTable)
    .values(
      sheets.map((sheet, index) => {
        const buyer = newBuyer();
        return {
          id: Bun.randomUUIDv7(),
          name: `${tag} ${index}`,
          email: buyerEmail(buyer),
          emailVerifiedAt: new Date(),
          organizationId: testDb.shopOrganizationId,
          ...sheet,
        };
      }),
    )
    .returning();
  return inserted.map((sheet) => ({
    ...sheet,
    buyer: String(sheet.email).replace("@example.com", ""),
    email: String(sheet.email),
  }));
};

const cartsOf = (customerId: string) =>
  testDb.db
    .select()
    .from(cartTable)
    .where(eq(cartTable.customerId, customerId));

const leave = async ({
  account,
  askCode,
  email,
}: Pick<Shopper, "account" | "askCode" | "email">) =>
  await account.deletion.post({ code: await askCode(email, "deletion") });

describe.concurrent("customer sheets", () => {
  test("lists a customer from their sign-in, before any cart, and a cart write that changes nothing writes none", async () => {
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
    expect(await cartsOf(shopper.customerId)).toEqual([]);

    const { data, error } = await api.customers.get({
      query: { search: shopper.email },
    });
    expect(error).toBeNull();
    expect(data).toEqual([
      {
        id: shopper.customerId,
        name: BUYER_NAME,
        email: shopper.email,
        createdAt: expect.any(Date),
        ordersCount: 0,
        totalSpent: [],
        lastOrderAt: null,
        account: { since: expect.any(Date), password: false, google: false },
        forgettable: true,
      },
    ]);
  });

  test("keeps one cart when the first cart writes race", async () => {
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
    expect(await cartsOf(shopper.customerId)).toHaveLength(1);
    const { data } = await shopper.cart.get(query);
    expect(data?.lines.map(({ variantId }) => variantId).sort()).toEqual(
      [cumin.id, paprika.id].sort(),
    );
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

    const search = shopper.email;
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
    const [shopper, variant] = await Promise.all([
      createShopper(testDb),
      createTestVariant(testDb),
    ]);
    const { customerId, email } = shopper;
    const order = await createTestOrder(testDb, shopper.buyer, "PAID");
    const filled = await shopper.cart.patch(
      { items: { add: [{ variantId: variant.id, quantity: 1 }] } },
      query,
    );
    expect(filled.error).toBeNull();
    expect(await cartsOf(customerId)).toHaveLength(1);
    expect((await leave(shopper)).error).toBeNull();
    expect(await cartsOf(customerId)).toEqual([]);

    const sheet = await api.customers({ id: customerId }).get();
    expect(sheet.data).toMatchObject({
      id: customerId,
      name: null,
      email: null,
      ordersCount: 1,
      totalSpent: [{ currency: "EUR", amount: order.totalAmount, orders: 1 }],
    });
    const listed = await orders.orders.get({ query: { customerId } });
    expect(listed.data).toEqual([
      expect.objectContaining({
        id: order.id,
        customer: { id: customerId, name: BUYER_NAME, email },
      }),
    ]);
    const found = await orders.orders.get({ query: { q: email } });
    expect(found.data?.map(({ id }) => id)).toEqual([order.id]);
    const closed = await shopper.cart.get(query);
    expect(closed.error).toMatchObject({
      status: 401,
      value: { code: "SESSION_REQUIRED" },
    });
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
    const cartsOfSheet = () => cartsOf(shopper.customerId);
    await testDb.db
      .delete(cartTable)
      .where(eq(cartTable.customerId, shopper.customerId));

    const calls = await Promise.all([
      shopper.cart.patch({}, query),
      shopper.cart.patch({ items: {} }, query),
      shopper.cart.patch({ discountCode: null }, query),
    ]);
    expect(calls.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(calls[0].data).toMatchObject({ lines: [] });
    expect(await cartsOfSheet()).toEqual([]);
  });

  test("writes no cart for a merge whose every line is skipped", async () => {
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
    expect(await cartsOf(shopper.customerId)).toEqual([]);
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
    const code = await shopper.askCode(shopper.email, "deletion");
    let deleted: ReturnType<typeof shopper.account.deletion.post> | undefined;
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
          const answer = await shopper.account.deletion.post({ code });
          settled = true;
          return answer;
        })();
        await waitFor(async () => {
          const waiting = await testDb.db.execute(
            sql`select 1 from pg_stat_activity where wait_event_type = 'Lock' and query ilike '%from "Customer"%for update%'`,
          );
          expect(settled || waiting.length > 0).toBe(true);
        });
      },
    );
    expect((await deleted)?.error).toBeNull();
    expect(patched.error).toBeNull();
    expect(await cartsOf(shopper.customerId)).toEqual([]);
  });

  test.serial(
    "a cart written while its account is deleted is refused, and leaves no cart",
    async () => {
      const [shopper, merging, cumin] = await Promise.all([
        createShopper(testDb),
        createShopper(testDb),
        createTestVariant(testDb),
      ]);
      const item = { variantId: cumin.id, quantity: 1 };
      const [patchCode, mergeCode] = await Promise.all([
        shopper.askCode(shopper.email, "deletion"),
        merging.askCode(merging.email, "deletion"),
      ]);
      const [deleted, patched] = await inTurn(
        testDb,
        customerCodeTable,
        patchCode.id,
        () => shopper.account.deletion.post({ code: patchCode }),
        () => shopper.cart.patch({ items: { add: [item] } }, query),
      );
      const [gone, merged] = await inTurn(
        testDb,
        customerCodeTable,
        mergeCode.id,
        () => merging.account.deletion.post({ code: mergeCode }),
        () => merging.cart.merge.post({ items: [item] }, query),
      );
      expect([deleted.error, gone.error]).toEqual([null, null]);
      expect([patched.status, merged.status]).toEqual([401, 401]);
      expect(patched.error?.value).toMatchObject({ code: "SESSION_REQUIRED" });
      expect(merged.error?.value).toMatchObject({ code: "SESSION_REQUIRED" });
      expect(await cartsOf(shopper.customerId)).toEqual([]);
      expect(await cartsOf(merging.customerId)).toEqual([]);
    },
  );

  test("an order keeps the name of its checkout once the account changes it, the next one takes the new one", async () => {
    const shopper = await createShopper(testDb);
    const variant = await createTestVariant(testDb, { stock: 3 });
    const place = async () => {
      const filled = await shopper.cart.patch(
        { items: { add: [{ variantId: variant.id, quantity: 1 }] } },
        query,
      );
      expect(filled.error).toBeNull();
      const { data } = await shopper.checkout.post({ delivery }, query);
      expectDefined(data);
      return data.order.id;
    };
    const rename = async (tag: string) => {
      const name = `Name ${tag}`;
      const { error } = await shopper.account.patch({ name });
      expect(error).toBeNull();
      return { name, email: shopper.email };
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
    expect(
      stripe.create.mock.calls.map(([params]) => params?.customer_email),
    ).toContain(shopper.email);
    const found = await Promise.all(
      [`name ${oldTag}`, `name ${newTag}`].map(
        async (q) => await orders.orders.get({ query: { q } }),
      ),
    );
    expect(found.map(({ data }) => data?.map(({ id }) => id))).toEqual([
      [first],
      [second],
    ]);
  });

  test("hides the members of the team and the customers of another merchant", async () => {
    const [member, foreign] = await Promise.all([
      createMember(testDb),
      otherMerchant(),
    ]);
    const { email } = await signInShopper({
      origin: foreign.site.origin,
      storeId: foreign.storeId,
    });
    const results = await Promise.all(
      [member.user.email, email].map(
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
    const paid = await createTestOrder(testDb, user.buyer, "PAID");
    const delivered = await createTestOrder(testDb, user.buyer, "PAID", {
      shipping: "DELIVERED",
    });
    await createTestOrder(testDb, user.buyer, "CANCELLED");
    await createTestOrder(testDb, user.buyer, "REFUNDED");

    const [list, byId] = await Promise.all([
      api.customers.get({ query: { search: tag } }),
      api.customers({ id: paid.customerId }).get(),
    ]);
    expect(list.data).toEqual([byId.data as CustomerModel.customerResult]);
    expect(byId.data).toEqual({
      id: paid.customerId,
      name: user.name,
      email: user.email,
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
      account: { since: expect.any(Date), password: false, google: false },
      forgettable: true,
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
      createTestOrder(testDb, buyer.buyer, "PAID"),
      createTestOrder(testDb, oldBuyer.buyer, "PAID"),
      createTestOrder(testDb, idle.buyer, "CANCELLED"),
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
      createTestOrder(testDb, big.buyer, "PAID", {
        totalAmount: 9000,
        createdAt: new Date(2026, 0, 1),
      }),
      createTestOrder(testDb, small.buyer, "PAID", {
        totalAmount: 1000,
        createdAt: new Date(2026, 0, 2),
      }),
      createTestOrder(testDb, small.buyer, "PAID", {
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
