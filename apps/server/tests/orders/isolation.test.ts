import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { stripeClient } from "@rechop/server/lib/stripe";
import { cartRouter } from "@rechop/server/modules/carts";
import { categoryRouter } from "@rechop/server/modules/categories";
import { discountRouter } from "@rechop/server/modules/discounts";
import type * as DiscountModel from "@rechop/server/modules/discounts/model";
import { ordersRouter } from "@rechop/server/modules/orders";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import * as authPlugin from "@rechop/server/plugins/auth.plugin";
import { asc, eq } from "drizzle-orm";

import { orderTable } from "../../drizzle/schema";
import { spiceWorldStoreId, testDb } from "../setup";
import {
  createMember,
  createMerchantOrder,
  createSessionCookie,
  createShop,
  createShopper,
  createTestOrder,
  createTestUser,
  createTestVariant,
  expectDefined,
  expectSingle,
  file,
  FR_SHIPPING,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  ownStock,
  randomLowerString,
  shippingAddress,
  shopOrigin,
  shopperAt,
  stockOf,
  translated,
} from "../utils/helper";
import { recordPurges } from "../utils/storefront";
import { serveDomains } from "../utils/stores";

await mockUtapi();
const image = `${import.meta.dir}/../public/cumin.webp`;
const query = { query: { locale: LOCALE } };

const foreignProduct = async (name = `cumin ${randomLowerString(8)}`) => {
  const { cookie, organizationId } = await createMember(testDb);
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
  const { data, error } = await treaty(productsRouter, headers).products.post({
    translations: translated(name),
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
  expect(error).toBeNull();
  expectSingle(data);
  const [variant] = data.variants;
  expectDefined(variant);
  return { cookie, organizationId, product: data, variantId: variant.id };
};

const send = async (type: string, session: Record<string, unknown>) => {
  const payload = JSON.stringify({
    id: `evt_${crypto.randomUUID()}`,
    object: "event",
    type,
    data: { object: { mode: "payment", ...session } },
  });
  const response = await authPlugin.auth.handler(
    new Request("http://localhost:3000/api/auth/stripe/webhook", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "stripe-signature":
          await stripeClient.webhooks.generateTestHeaderStringAsync({
            payload,
            secret: Bun.env.STRIPE_WEBHOOK_SECRET as string,
          }),
      },
      body: payload,
    }),
  );
  return response.status;
};

describe.concurrent("Sales isolation", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  test("refuses another merchant's variant in a Spice World cart like an unknown one", async () => {
    const [{ variantId }, cookie] = await Promise.all([
      foreignProduct(),
      createSessionCookie(testDb, "customer"),
    ]);
    const { cart } = treaty(cartRouter, {
      headers: { cookie, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
    }).stores({ storeId: spiceWorldStoreId });
    const add = (id: string) =>
      cart.patch({ items: { add: [{ variantId: id, quantity: 1 }] } }, query);
    const quote = (id: string) =>
      cart.quote.post({ items: [{ variantId: id, quantity: 1 }] }, query);
    const ghost = Bun.randomUUIDv7();
    const [foreign, unknown, foreignQuote, unknownQuote] = await Promise.all([
      add(variantId),
      add(ghost),
      quote(variantId),
      quote(ghost),
    ]);
    const notFound = (id: string) => ({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            { code: "VARIANT_NOT_FOUND", field: "items.add", ids: [id] },
          ],
        },
      },
    });
    expect(foreign.error).toMatchObject(notFound(variantId));
    expect(unknown.error).toMatchObject(notFound(ghost));
    expect(foreignQuote.data?.lines).toEqual([]);
    expect(unknownQuote.data?.lines).toEqual([]);
  });

  test("settles another merchant's orders from Stripe in that merchant's catalog", async () => {
    const [{ organizationId, product, variantId }, userId] = await Promise.all([
      foreignProduct(),
      createTestUser(testDb),
    ]);
    const expiring = await createMerchantOrder(testDb, {
      organizationId,
      userId,
      variantId,
    });
    expect(await stockOf(testDb, variantId)).toBe(0);
    const { result, stale } = await recordPurges(() =>
      send("checkout.session.expired", {
        id: expiring.stripeSessionId,
        metadata: { orderId: expiring.id },
      }),
    );
    expect(result).toBe(200);
    expect(stale).toEqual([
      `org:${organizationId}:products`,
      `product:${product.id}`,
    ]);
    expect(await stockOf(testDb, variantId)).toBe(1);
    const paying = await createMerchantOrder(testDb, {
      organizationId,
      userId,
      variantId,
    });
    expect(
      await send("checkout.session.completed", {
        id: paying.stripeSessionId,
        metadata: { orderId: paying.id },
        payment_status: "paid",
        payment_intent: `pi_${paying.id}`,
        amount_total: paying.totalAmount,
      }),
    ).toBe(200);
    const orders = await testDb.db.query.order.findMany({
      where: { id: { in: [expiring.id, paying.id] } },
      columns: { id: true, status: true },
      orderBy: { id: "asc" },
    });
    expect(orders).toEqual([
      { id: expiring.id, status: "CANCELLED" },
      { id: paying.id, status: "PAID" },
    ]);
    expect(await stockOf(testDb, variantId)).toBe(0);
    expect(
      await send("refund.created", {
        object: "refund",
        charge: `ch_${paying.id}`,
        payment_intent: `pi_${paying.id}`,
        status: "succeeded",
      }),
    ).toBe(200);
    const refunded = await testDb.db.query.order.findFirst({
      where: { id: paying.id },
      columns: { status: true },
    });
    expect(refunded).toEqual({ status: "REFUNDED" });
  });

  test("numbers each store's orders on its own, without a gap under concurrent checkouts", async () => {
    const [shoppers, variant, { variantId, organizationId }, userId] =
      await Promise.all([
        Promise.all(Array.from({ length: 6 }, () => createShopper(testDb))),
        createTestVariant(testDb, { stock: 10 }),
        foreignProduct(),
        createTestUser(testDb),
      ]);
    const placed = await Promise.all(
      shoppers.map((shopper) =>
        shopper.order({
          items: [{ variantId: variant.id, quantity: 1 }],
          shippingAddress,
          locale: LOCALE,
        }),
      ),
    );
    expect(placed.map(({ error }) => error)).toEqual(new Array(6).fill(null));
    const theirs = await createMerchantOrder(testDb, {
      organizationId,
      userId,
      variantId,
    });
    expect(theirs.number).toBe(1001);
    const numbers = await testDb.db
      .select({ number: orderTable.number })
      .from(orderTable)
      .where(eq(orderTable.storeId, spiceWorldStoreId))
      .orderBy(asc(orderTable.number));
    expect(numbers.map(({ number }) => number)).toEqual(
      numbers.map((_, index) => 1001 + index),
    );
    expect(placed.map(({ data }) => data?.order.storeId)).toEqual(
      new Array(6).fill(spiceWorldStoreId),
    );
  });

  test("shows a customer only the orders of the store they shop in", async () => {
    const [shopper, { variantId, organizationId }, member, cookie] =
      await Promise.all([
        createShopper(testDb),
        foreignProduct(),
        createSessionCookie(testDb),
        createSessionCookie(testDb, "customer"),
      ]);
    const handle = `shop-${randomLowerString(10)}`;
    const { data: store, error: refused } = await treaty(storeRouter, {
      headers: { cookie: member },
    }).stores.post({
      name: `Shop ${handle}`,
      currency: "EUR",
      shipping: FR_SHIPPING,
      prices: { shareWith: spiceWorldStoreId },
      handle,
      locales: [LOCALE],
      defaultLocale: LOCALE,
    });
    expect(refused).toBeNull();
    expectDefined(store);
    const [ours, sister, theirs] = await Promise.all([
      createTestOrder(testDb, shopper.userId, "PAID"),
      createTestOrder(testDb, shopper.userId, "PAID", { storeId: store.id }),
      createMerchantOrder(testDb, {
        organizationId,
        userId: shopper.userId,
        variantId,
      }),
    ]);
    const host = `${handle}.example.com`;
    await serveDomains(testDb, store.id, { add: [host] });
    const listed = (orders: { id: string; storeId: string }[] | null) =>
      orders?.map(({ id, storeId }) => ({ id, storeId }));
    const [sisterShop, crossed, direct] = await Promise.all([
      shopper.shopAt(originOf(host), store.id),
      shopper.shopAt(shopOrigin, store.id),
      shopperAt({ cookie }, spiceWorldStoreId),
    ]);
    const [here, there] = await Promise.all([
      shopper.orders.get({ query: {} }),
      sisterShop.orders.get({ query: {} }),
    ]);
    expect(theirs.status).toBe("PENDING");
    expect(listed(here.data)).toEqual([
      { id: ours.id, storeId: spiceWorldStoreId },
    ]);
    expect(listed(there.data)).toEqual([{ id: sister.id, storeId: store.id }]);
    const refusals = await Promise.all(
      [crossed, direct].flatMap(({ cart, checkout, orders }) => [
        orders.get({ query: {} }),
        cart.get(query),
        cart.patch({ discountCode: null }, query),
        checkout.post({ shippingAddress }, query),
      ]),
    );
    expect(refusals.map(({ error }) => error)).toMatchObject(
      new Array(8).fill({
        status: 403,
        value: { code: "SHOP_ORIGIN_REQUIRED" },
      }),
    );
  });

  test("lets two merchants hand out the same discount code, once each", async () => {
    const [mine, theirs] = await Promise.all([
      createMember(testDb),
      createMember(testDb),
    ]);
    const code = `SAME-${randomLowerString(8).toUpperCase()}`;
    const create = (cookie: string) =>
      treaty(discountRouter, { headers: { cookie } }).discounts.post({
        translations: named(`code ${randomLowerString(8)}`),
        kind: "PERCENT",
        percent: 10,
        appliesTo: "ORDER",
        codes: { code },
      });
    const [first, second] = await Promise.all([
      create(mine.cookie),
      create(theirs.cookie),
    ]);
    expect([first.status, second.status]).toEqual([201, 201]);
    const again = await create(mine.cookie);
    expect(again.error).toMatchObject({
      status: 409,
      value: { code: "DISCOUNT_CODE_ALREADY_EXISTS" },
    });
  });

  test("keeps one cart per store for the same customer", async () => {
    const [cookie, member, first, second] = await Promise.all([
      createSessionCookie(testDb, "customer"),
      createSessionCookie(testDb),
      createTestVariant(testDb),
      createTestVariant(testDb),
    ]);
    const handle = `shop-${randomLowerString(10)}`;
    const { data: store, error: refused } = await treaty(storeRouter, {
      headers: { cookie: member },
    }).stores.post({
      name: `Shop ${handle}`,
      currency: "EUR",
      shipping: FR_SHIPPING,
      prices: { shareWith: spiceWorldStoreId },
      handle,
      locales: [LOCALE],
      defaultLocale: LOCALE,
    });
    expect(refused).toBeNull();
    expectDefined(store);
    const host = `${handle}.example.com`;
    await serveDomains(testDb, store.id, { add: [host] });
    const [{ cart: here }, { cart: there }] = await Promise.all([
      shopperAt(
        { cookie, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
        spiceWorldStoreId,
      ),
      shopperAt({ cookie, [PUBLIC_ORIGIN_HEADER]: originOf(host) }, store.id),
    ]);
    const [added, alsoAdded] = await Promise.all([
      here.patch(
        { items: { add: [{ variantId: first.id, quantity: 1 }] } },
        query,
      ),
      there.patch(
        { items: { add: [{ variantId: second.id, quantity: 2 }] } },
        query,
      ),
    ]);
    expect([added.error, alsoAdded.error]).toEqual([null, null]);
    const lineId = added.data?.lines[0]?.id;
    expectDefined(lineId);
    const [{ data: mine }, { data: other }, crossed] = await Promise.all([
      here.get(query),
      there.get(query),
      there.patch({ items: { set: [{ id: lineId, quantity: 3 }] } }, query),
    ]);
    expect(
      mine?.lines.map(({ variantId, quantity }) => ({ variantId, quantity })),
    ).toEqual([{ variantId: first.id, quantity: 1 }]);
    expect(
      other?.lines.map(({ variantId, quantity }) => ({ variantId, quantity })),
    ).toEqual([{ variantId: second.id, quantity: 2 }]);
    expect(crossed.error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [{ code: "CART_LINE_NOT_FOUND", ids: [lineId] }],
        },
      },
    });
  });

  test("refuses a discount that targets another merchant's product, and never offers it", async () => {
    const name = `paprika ${randomLowerString(8)}`;
    const [{ product }, cookie] = await Promise.all([
      foreignProduct(name),
      createSessionCookie(testDb),
    ]);
    const { discounts } = treaty(discountRouter, { headers: { cookie } });
    const [created, targets] = await Promise.all([
      discounts.post({
        translations: named(`promo ${randomLowerString(8)}`),
        kind: "PERCENT",
        percent: 10,
        appliesTo: "ITEMS",
        automatic: true,
        targets: [{ productId: product.id, role: "BUY" }],
      }),
      discounts.targets.get({ query: { q: name } }),
    ]);
    expect(created.error).toMatchObject({
      status: 400,
      value: { code: "DISCOUNT_TARGET_NOT_FOUND" },
    });
    expect(targets.data).toEqual([]);
  });

  test("keeps another merchant's orders out of a Spice World member's reach", async () => {
    const [{ cookie, organizationId, variantId }, userId, ours] =
      await Promise.all([
        foreignProduct(),
        createTestUser(testDb),
        createSessionCookie(testDb),
      ]);
    const order = await createMerchantOrder(testDb, {
      organizationId,
      userId,
      variantId,
    });
    const spiceWorld = treaty(ordersRouter, { headers: { cookie: ours } });
    const merchant = treaty(ordersRouter, { headers: { cookie } });
    const placed = spiceWorld.orders({ id: order.id });
    const [one, list, facets, cancelled, prepared, listed, own] =
      await Promise.all([
        placed.get(),
        spiceWorld.orders.get({ query: { customerId: order.customerId } }),
        spiceWorld.orders.facets.get({
          query: { customerId: order.customerId },
        }),
        placed.status.patch({ status: "CANCELLED" }),
        placed
          .fulfillments({ fulfillmentId: order.fulfillmentId })
          .patch({ status: "PREPARED" }),
        spiceWorld.orders.get({ query: { storeId: order.storeId } }),
        merchant.orders.get({ query: { customerId: order.customerId } }),
      ]);
    const notFound = { status: 404, value: { code: "ORDER_NOT_FOUND" } };
    expect(one.error).toMatchObject(notFound);
    expect(cancelled.error).toMatchObject(notFound);
    expect(prepared.error).toMatchObject(notFound);
    expect(listed.data).toEqual([]);
    expect(list.data).toEqual([]);
    expect(facets.data?.status).toMatchObject({ PENDING: 0 });
    expect(own.data?.map(({ id, status }) => ({ id, status }))).toEqual([
      { id: order.id, status: "PENDING" },
    ]);
  });

  test("counts only the merchant's own paid orders in its revenue and facets", async () => {
    const [{ cookie }] = await Promise.all([
      createMember(testDb),
      createTestOrder(testDb, await createTestUser(testDb), "PAID"),
    ]);
    const { orders } = treaty(ordersRouter, { headers: { cookie } });
    const [revenue, facets] = await Promise.all([
      orders.revenue.get({ query: { period: "7d" } }),
      orders.facets.get({ query: {} }),
    ]);
    expect(revenue.error).toBeNull();
    expect(
      revenue.data?.currencies
        .flatMap(({ days, previousRevenue }) => [
          previousRevenue,
          ...days.map((day) => day.revenue + day.orders),
        ])
        .filter((sum) => sum !== 0),
    ).toEqual([]);
    expect(facets.data).toMatchObject({
      status: { PAID: 0 },
      revenue: [],
      previousRevenue: [],
      paidOrders: 0,
      toPrepare: 0,
    });
  });

  test("never applies, redeems or shows another merchant's discounts in Spice World", async () => {
    const [{ cookie }, variant, shopper, ours] = await Promise.all([
      createMember(testDb),
      createTestVariant(testDb, { price: 1000 }),
      createSessionCookie(testDb, "customer"),
      createSessionCookie(testDb),
    ]);
    const theirs = treaty(discountRouter, { headers: { cookie } });
    const name = `welcome ${randomLowerString(8)}`;
    const code = `THEIRS-${randomLowerString(8).toUpperCase()}`;
    const [automatic, coded] = await Promise.all([
      theirs.discounts.post({
        translations: named(name),
        kind: "PERCENT",
        percent: 10,
        appliesTo: "ORDER",
        automatic: true,
      }),
      theirs.discounts.post({
        translations: named(`code ${randomLowerString(8)}`),
        kind: "PERCENT",
        percent: 10,
        appliesTo: "ORDER",
        codes: { code },
      }),
    ]);
    expect(coded.error).toBeNull();
    expectDefined(automatic.data);
    const { cart } = treaty(cartRouter, {
      headers: { cookie: shopper, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
    }).stores({ storeId: spiceWorldStoreId });
    const items = [{ variantId: variant.id, quantity: 1 }];
    const [quoted, redeemed] = await Promise.all([
      cart.quote.post({ items }, query),
      cart.patch({ items: { add: items }, discountCode: code }, query),
    ]);
    expect(
      quoted.data?.promotions.map(({ discountId }) => discountId),
    ).not.toContain(automatic.data.id);
    expect(redeemed.error).toMatchObject({
      status: 404,
      value: { code: "DISCOUNT_CODE_NOT_FOUND" },
    });
    const { discounts } = treaty(discountRouter, { headers: { cookie: ours } });
    const discount = discounts({ id: automatic.data.id });
    const edit = {
      kind: "PERCENT",
      percent: 20,
      amounts: [],
      storeIds: null,
      appliesTo: "ORDER",
      oncePerCustomer: false,
      active: true,
      startsAt: automatic.data.startsAt,
      endsAt: null,
    } satisfies DiscountModel.patchBody;
    const version = { headers: { "x-version": automatic.data.version } };
    const [one, list, patched, renamed, deleted, own] = await Promise.all([
      discount.get(),
      discounts.get({ query: { q: name } }),
      discount.patch(edit, version),
      discount.patch(
        { ...edit, translations: { create: named(name) } },
        version,
      ),
      discount.delete(),
      theirs.discounts({ id: automatic.data.id }).get(),
    ]);
    const notFound = { status: 404, value: { code: "DISCOUNT_NOT_FOUND" } };
    expect(one.error).toMatchObject(notFound);
    expect(patched.error).toMatchObject(notFound);
    expect(renamed.error).toMatchObject(notFound);
    expect(deleted.error).toMatchObject(notFound);
    expect(list.data).toEqual([]);
    expect(own.data).toMatchObject({ id: automatic.data.id, percent: 10 });
  });
});
