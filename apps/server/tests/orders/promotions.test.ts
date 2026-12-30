import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { cartRouter } from "@rechop/server/modules/carts";
import { discountRouter } from "@rechop/server/modules/discounts";
import type * as DiscountModel from "@rechop/server/modules/discounts/model";
import { productsRouter } from "@rechop/server/modules/products";
import { eq } from "drizzle-orm";

import {
  discountCodeTable,
  discountTable,
  orderTable,
} from "../../drizzle/schema";
import { spiceWorldStoreId, termsId, testDb } from "../setup";
import {
  createSessionCookie,
  createTestVariant,
  delivery,
  expectDefined,
  expectNoDrift,
  inLocale,
  LOCALE,
  mockStripe,
  named,
  payOrder,
  randomLowerString,
  shopPages,
  stockOf,
} from "../utils/helper";
import { shopperHeaders } from "../utils/shoppers";

const admin = treaty(discountRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

const catalog = treaty(productsRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

const shopper = async () =>
  treaty(cartRouter, {
    headers: await shopperHeaders(),
  });

type Shop = Awaited<ReturnType<typeof shopper>>;

const promote = async (body: Omit<DiscountModel.postBody, "translations">) => {
  const { data, error } = await admin.discounts.post({
    translations: named(`promo ${randomLowerString(6)}`),
    ...body,
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const automatic = (
  body: Omit<DiscountModel.postBody, "translations" | "automatic">,
) => promote({ ...body, automatic: true });

const withCode = async (
  body: Omit<DiscountModel.postBody, "translations" | "codes">,
) => {
  const code = `P${randomLowerString(12).toUpperCase()}`;
  const created = await promote({ ...body, codes: { code } });
  return { ...created, code };
};

interface Line {
  quantity: number;
  variantId: string;
}

const browserCarts = new WeakMap<
  Shop,
  { items: Line[]; discountCode?: string }
>();

const add = async (api: Shop, lines: Line[], discountCode?: string | null) => {
  const held = browserCarts.get(api) ?? { items: [] };
  const items = [...held.items.map((line) => ({ ...line }))];
  for (const line of lines) {
    const same = items.find(({ variantId }) => variantId === line.variantId);
    if (same) {
      same.quantity += line.quantity;
    } else {
      items.push({ ...line });
    }
  }
  const code =
    discountCode === undefined
      ? held.discountCode
      : (discountCode ?? undefined);
  const cart = { items, ...(code && { discountCode: code }) };
  browserCarts.set(api, cart);
  const { data, error } = await api
    .stores({ storeId: spiceWorldStoreId })
    .cart.quote.post(cart, { query: { locale: LOCALE } });
  expect(error).toBeNull();
  expectDefined(data);
  return {
    ...data,
    promotions: data.promotions.filter(
      ({ name }) => name !== "Livraison offerte",
    ),
  };
};

const checkout = async (api: Shop) => {
  const { data, error } = await api
    .stores({ storeId: spiceWorldStoreId })
    .checkout.post(
      { ...shopPages, termsId, delivery, ...browserCarts.get(api) },
      { query: { locale: LOCALE } },
    );
  expect(error).toBeNull();
  expectDefined(data);
  return data.order;
};

const variants = (...prices: number[]) =>
  Promise.all(prices.map((price) => createTestVariant(testDb, { price })));

describe.concurrent("Promotions", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  test("an automatic percent off waits for its item count, then applies without a code", async () => {
    const api = await shopper();
    const [spice] = await variants(1000);
    expectDefined(spice);
    const promo = await automatic({
      kind: "PERCENT",
      percent: 10,
      appliesTo: "ITEMS",
      minQuantity: 3,
      targets: [{ variantId: spice.id }],
    });
    expect(promo).toMatchObject({ automatic: true, codes: [], state: "live" });
    const short = await add(api, [{ variantId: spice.id, quantity: 2 }]);
    expect(short).toMatchObject({
      discountAmount: 0,
      blockedBy: null,
      promotions: [
        {
          discountId: promo.id,
          code: null,
          status: "almost",
          missingQuantity: 1,
          amount: 0,
        },
      ],
    });
    const cart = await add(api, [{ variantId: spice.id, quantity: 1 }]);
    expect(cart).toMatchObject({
      subtotalAmount: 3000,
      discountAmount: 300,
      totalAmount: 3200,
      promotions: [{ discountId: promo.id, status: "applied", amount: 300 }],
    });
    const order = await checkout(api);
    expect(order).toMatchObject({
      discountCode: null,
      discountCodeId: null,
      discountAmount: 300,
      totalAmount: 3200,
      discounts: [
        { discountId: promo.id, name: inLocale(promo.name), amount: 300 },
      ],
    });
    expect(stripe.coupons).toHaveBeenCalledWith(
      expect.objectContaining({ amount_off: 300, name: inLocale(promo.name) }),
      expect.objectContaining({
        stripeAccount: `acct_test_${testDb.shopOrganizationId}`,
      }),
    );
    await expectNoDrift(testDb);
  });

  test("a fixed price charges each full group of the dearest items, the rest at full price", async () => {
    const api = await shopper();
    const spices = await variants(1000, 900, 800, 700);
    const promo = await automatic({
      kind: "FIXED_PRICE",
      amounts: [{ currency: "EUR", value: 2000, minSubtotal: 0 }],
      appliesTo: "ITEMS",
      minQuantity: 3,
      targets: spices.map(({ id }) => ({ variantId: id })),
    });
    const cart = await add(
      api,
      spices.map(({ id }) => ({ variantId: id, quantity: 1 })),
    );
    expect(cart).toMatchObject({
      subtotalAmount: 3400,
      discountAmount: 700,
      promotions: [{ discountId: promo.id, status: "applied", amount: 700 }],
    });
    const cheapest = cart.lines.find(({ unitPrice }) => unitPrice === 700);
    expect(cheapest?.discountAmount).toBe(0);
    const order = await checkout(api);
    expect(order.discountAmount).toBe(700);
    expect(
      order.items.reduce((sum, { discountAmount }) => sum + discountAmount, 0),
    ).toBe(700);
    await expectNoDrift(testDb);
  });

  test("buy two get one takes the cheapest eligible units off, once per full group", async () => {
    const api = await shopper();
    const [dear, cheap] = await variants(1000, 600);
    expectDefined(dear);
    expectDefined(cheap);
    const targets = [dear, cheap].flatMap(({ id }) => [
      { variantId: id, role: "BUY" as const },
      { variantId: id, role: "GET" as const },
    ]);
    const promo = await automatic({
      kind: "BUY_GET",
      percent: 100,
      appliesTo: "ITEMS",
      minQuantity: 2,
      getQuantity: 1,
      targets,
    });
    const short = await add(api, [
      { variantId: dear.id, quantity: 1 },
      { variantId: cheap.id, quantity: 1 },
    ]);
    expect(short.promotions).toMatchObject([
      { discountId: promo.id, status: "almost", missingQuantity: 1 },
    ]);
    const one = await add(api, [{ variantId: dear.id, quantity: 1 }]);
    expect(one).toMatchObject({
      subtotalAmount: 2600,
      discountAmount: 600,
      promotions: [{ status: "applied", amount: 600 }],
    });
    const two = await add(api, [{ variantId: dear.id, quantity: 3 }]);
    expect(two).toMatchObject({
      subtotalAmount: 5600,
      discountAmount: 1600,
    });
    await expectNoDrift(testDb);
  });

  test("a gift joins the order at full price, fully off, reserves its stock and is never a line the site sends", async () => {
    const api = await shopper();
    const [spice] = await variants(1000);
    const gift = await createTestVariant(testDb, { price: 1500, stock: 5 });
    expectDefined(spice);
    const promo = await automatic({
      kind: "BUY_GET",
      amounts: [{ currency: "EUR", minSubtotal: 3000 }],
      percent: 100,
      appliesTo: "ITEMS",
      getQuantity: 1,
      gift: true,
      targets: [
        { variantId: spice.id, role: "BUY" },
        { variantId: gift.id, role: "GET" },
      ],
    });
    const short = await add(api, [{ variantId: spice.id, quantity: 2 }]);
    expect(short).toMatchObject({
      lines: [{ variantId: spice.id }],
      promotions: [
        { discountId: promo.id, status: "almost", missingAmount: 1000 },
      ],
    });
    const cart = await add(api, [{ variantId: spice.id, quantity: 1 }]);
    expect(cart).toMatchObject({
      subtotalAmount: 4500,
      discountAmount: 1500,
      shippingAmount: 500,
      totalAmount: 3500,
      lines: [
        {
          item: { variantId: spice.id, quantity: 3 },
          variantId: spice.id,
          giftOf: null,
          discountAmount: 0,
        },
        {
          item: null,
          variantId: gift.id,
          giftOf: promo.id,
          quantity: 1,
          totalPrice: 1500,
          discountAmount: 1500,
        },
      ],
    });
    const order = await checkout(api);
    expect(order.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          variantId: gift.id,
          giftOf: promo.id,
          unitPrice: 1500,
          discountAmount: 1500,
        }),
      ]),
    );
    expect(await stockOf(testDb, gift.id)).toBe(4);
    await expectNoDrift(testDb);
  });

  test("an out of stock gift makes its promotion unavailable without blocking the cart", async () => {
    const api = await shopper();
    const [spice] = await variants(1000);
    const gift = await createTestVariant(testDb, { price: 500, stock: 0 });
    expectDefined(spice);
    const promo = await automatic({
      kind: "BUY_GET",
      percent: 100,
      appliesTo: "ITEMS",
      getQuantity: 1,
      gift: true,
      targets: [
        { variantId: spice.id, role: "BUY" },
        { variantId: gift.id, role: "GET" },
      ],
    });
    const cart = await add(api, [{ variantId: spice.id, quantity: 1 }]);
    expect(cart).toMatchObject({
      blockedBy: null,
      discountAmount: 0,
      lines: [{ variantId: spice.id }],
      promotions: [{ discountId: promo.id, status: "unavailable" }],
    });
    expect(cart.lines).toHaveLength(1);
  });

  test("the bigger of two non-combinable promotions wins; a beaten code is kept, never charged nor used", async () => {
    const api = await shopper();
    const [spice] = await variants(2000);
    expectDefined(spice);
    const targets = [{ variantId: spice.id }];
    const auto = await automatic({
      kind: "PERCENT",
      percent: 10,
      appliesTo: "ITEMS",
      targets,
    });
    const weak = await withCode({
      kind: "PERCENT",
      percent: 5,
      appliesTo: "ITEMS",
      targets,
    });
    const cart = await add(
      api,
      [{ variantId: spice.id, quantity: 1 }],
      weak.code,
    );
    expect(cart).toMatchObject({
      discountAmount: 200,
      blockedBy: null,
      discount: {
        code: weak.code,
        problem: "A better promotion applies instead of this code",
      },
    });
    expect(cart.promotions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ discountId: auto.id, status: "applied" }),
        expect.objectContaining({ discountId: weak.id, status: "outranked" }),
      ]),
    );
    const order = await checkout(api);
    expect(order).toMatchObject({
      discountCodeId: null,
      discountAmount: 200,
      discounts: [{ discountId: auto.id, amount: 200 }],
    });
    const [code] = await testDb.db
      .select({ used: discountCodeTable.used })
      .from(discountCodeTable)
      .where(eq(discountCodeTable.code, weak.code));
    expect(code?.used).toBe(0);
    const other = await shopper();
    const strong = await withCode({
      kind: "PERCENT",
      percent: 25,
      appliesTo: "ITEMS",
      targets,
    });
    const better = await add(
      other,
      [{ variantId: spice.id, quantity: 1 }],
      strong.code,
    );
    expect(better).toMatchObject({
      discountAmount: 500,
      discount: { code: strong.code, problem: null },
    });
    expect(better.promotions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ discountId: auto.id, status: "outranked" }),
        expect.objectContaining({ discountId: strong.id, status: "applied" }),
      ]),
    );
    await expectNoDrift(testDb);
  });

  test("combinable promotions stack: item discounts first, then the order discount on what is left", async () => {
    const api = await shopper();
    const [spice] = await variants(2000);
    expectDefined(spice);
    const auto = await automatic({
      kind: "PERCENT",
      percent: 10,
      appliesTo: "ITEMS",
      combinable: true,
      targets: [{ variantId: spice.id }],
    });
    const coded = await withCode({
      kind: "AMOUNT",
      amounts: [{ currency: "EUR", value: 500, minSubtotal: 3600 }],
      appliesTo: "ORDER",
      combinable: true,
    });
    const cart = await add(
      api,
      [{ variantId: spice.id, quantity: 2 }],
      coded.code,
    );
    expect(cart).toMatchObject({
      subtotalAmount: 4000,
      discountAmount: 900,
      discount: { code: coded.code, problem: null },
      promotions: [
        { discountId: coded.id, status: "applied", amount: 500 },
        { discountId: auto.id, status: "applied", amount: 400 },
      ],
    });
    const order = await checkout(api);
    expect(order).toMatchObject({
      discountCode: coded.code,
      discountAmount: 900,
    });
    expect(order.discounts).toHaveLength(2);
    const short = await shopper();
    const alone = await add(
      short,
      [{ variantId: spice.id, quantity: 1 }],
      coded.code,
    );
    expect(alone).toMatchObject({
      discountAmount: 200,
      discount: { problem: "This code needs 3600 cents of eligible items" },
    });
    expect(alone.blockedBy).not.toBeNull();
    await expectNoDrift(testDb);
  });

  test("a once-per-customer automatic promotion goes to the first order only", async () => {
    const api = await shopper();
    const [spice] = await variants(1000);
    expectDefined(spice);
    const promo = await automatic({
      kind: "AMOUNT",
      amounts: [{ currency: "EUR", value: 300, minSubtotal: 0 }],
      appliesTo: "ITEMS",
      oncePerCustomer: true,
      targets: [{ variantId: spice.id }],
    });
    await add(api, [{ variantId: spice.id, quantity: 1 }]);
    const first = await checkout(api);
    expect(first.discounts).toEqual([
      {
        discountId: promo.id,
        name: inLocale(promo.name),
        amount: 300,
        shippingAmount: 0,
      },
    ]);
    await payOrder(first);
    const cart = await add(api, [{ variantId: spice.id, quantity: 1 }]);
    expect(cart).toMatchObject({ discountAmount: 0, promotions: [] });
    await expectNoDrift(testDb);
  });

  test("a code can give a gift: the gift line is free and the code is not refused", async () => {
    const api = await shopper();
    const [spice] = await variants(1000);
    const gift = await createTestVariant(testDb, { price: 1500, stock: 5 });
    expectDefined(spice);
    const promo = await withCode({
      kind: "BUY_GET",
      percent: 100,
      appliesTo: "ITEMS",
      getQuantity: 1,
      gift: true,
      targets: [
        { variantId: spice.id, role: "BUY" },
        { variantId: gift.id, role: "GET" },
      ],
    });
    const cart = await add(
      api,
      [{ variantId: spice.id, quantity: 1 }],
      promo.code,
    );
    expect(cart).toMatchObject({
      blockedBy: null,
      discount: { code: promo.code, problem: null },
      subtotalAmount: 2500,
      discountAmount: 1500,
      totalAmount: 1500,
    });
    const order = await checkout(api);
    expect(order).toMatchObject({ discountCode: promo.code });
    expect(order.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ variantId: gift.id, giftOf: promo.id }),
      ]),
    );
    await expectNoDrift(testDb);
  });

  test("a promotion that would raise the total, by losing free shipping, is left out", async () => {
    const api = await shopper();
    const [spice] = await variants(5050);
    expectDefined(spice);
    const promo = await automatic({
      kind: "PERCENT",
      percent: 2,
      appliesTo: "ITEMS",
      combinable: true,
      targets: [{ variantId: spice.id }],
    });
    const cart = await add(api, [{ variantId: spice.id, quantity: 1 }]);
    expect(cart).toMatchObject({
      discountAmount: 0,
      shippingAmount: 0,
      totalAmount: 5050,
      promotions: [{ discountId: promo.id, status: "outranked", amount: 0 }],
    });
  });

  test("a BUY_GET whose bought product is deleted ends instead of applying to any item", async () => {
    const api = await shopper();
    const [spice] = await variants(1000);
    const bought = await createTestVariant(testDb, { status: "DRAFT" });
    const gift = await createTestVariant(testDb, { price: 800, stock: 5 });
    expectDefined(spice);
    const promo = await automatic({
      kind: "BUY_GET",
      percent: 100,
      appliesTo: "ITEMS",
      getQuantity: 1,
      gift: true,
      targets: [
        { productId: bought.productId, role: "BUY" },
        { variantId: gift.id, role: "GET" },
      ],
    });
    const removed = await catalog.products({ id: bought.productId }).delete();
    expect(removed.error).toBeNull();
    const cart = await add(api, [{ variantId: spice.id, quantity: 1 }]);
    expect(cart).toMatchObject({ discountAmount: 0, promotions: [] });
    expect(cart.lines).toHaveLength(1);
    const { data, error } = await admin.discounts({ id: promo.id }).get();
    expect(error).toBeNull();
    expect(data).toMatchObject({ state: "ended" });
    await expectNoDrift(testDb);
  });

  test("a customer back from Stripe keeps a once-per-customer automatic promotion, and the abandoned order is cancelled", async () => {
    const api = await shopper();
    const [spice] = await variants(1000);
    expectDefined(spice);
    const promo = await automatic({
      kind: "AMOUNT",
      amounts: [{ currency: "EUR", value: 300, minSubtotal: 0 }],
      appliesTo: "ITEMS",
      oncePerCustomer: true,
      targets: [{ variantId: spice.id }],
    });
    await add(api, [{ variantId: spice.id, quantity: 1 }]);
    const left = await checkout(api);
    const cart = await add(api, [{ variantId: spice.id, quantity: 1 }]);
    expect(cart).toMatchObject({ discountAmount: 300 });
    const back = await checkout(api);
    expect(back).toMatchObject({
      discountAmount: 300,
      discounts: [{ discountId: promo.id, amount: 300 }],
    });
    const [abandoned] = await testDb.db
      .select({ status: orderTable.status })
      .from(orderTable)
      .where(eq(orderTable.id, left.id));
    expect(abandoned?.status).toBe("CANCELLED");
    await expectNoDrift(testDb);
  });

  test("an automatic promotion that would leave less than the card minimum is left out", async () => {
    const api = await shopper();
    const [cheap] = await variants(40);
    expectDefined(cheap);
    const promo = await automatic({
      kind: "FREE_SHIPPING",
      appliesTo: "ITEMS",
      combinable: true,
      targets: [{ variantId: cheap.id }],
    });
    const cart = await add(api, [{ variantId: cheap.id, quantity: 1 }]);
    expect(cart).toMatchObject({
      blockedBy: null,
      shippingAmount: 500,
      totalAmount: 540,
      promotions: [{ discountId: promo.id, status: "outranked" }],
    });
    expect(await checkout(api)).toMatchObject({ totalAmount: 540 });
    await expectNoDrift(testDb);
  });

  test("a fixed price only takes the groups it makes cheaper", async () => {
    const api = await shopper();
    const [dear, cheap] = await variants(1000, 300);
    expectDefined(dear);
    expectDefined(cheap);
    await automatic({
      kind: "FIXED_PRICE",
      amounts: [{ currency: "EUR", value: 1500, minSubtotal: 0 }],
      appliesTo: "ITEMS",
      minQuantity: 2,
      targets: [{ variantId: dear.id }, { variantId: cheap.id }],
    });
    const cart = await add(api, [
      { variantId: dear.id, quantity: 2 },
      { variantId: cheap.id, quantity: 2 },
    ]);
    expect(cart).toMatchObject({ subtotalAmount: 2600, discountAmount: 500 });
  });

  test("a gift goes to the promotion the cart reaches, never to one it misses", async () => {
    const api = await shopper();
    const [spice] = await variants(1000);
    const gift = await createTestVariant(testDb, { price: 500, stock: 1 });
    expectDefined(spice);
    const rule = {
      kind: "BUY_GET" as const,
      percent: 100,
      appliesTo: "ITEMS" as const,
      getQuantity: 1,
      gift: true,
      targets: [
        { variantId: spice.id, role: "BUY" as const },
        { variantId: gift.id, role: "GET" as const },
      ],
    };
    const missed = await automatic({
      ...rule,
      amounts: [{ currency: "EUR", minSubtotal: 100_000 }],
    });
    const reached = await automatic(rule);
    const cart = await add(api, [{ variantId: spice.id, quantity: 1 }]);
    expect(cart.promotions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ discountId: missed.id, status: "almost" }),
        expect.objectContaining({ discountId: reached.id, status: "applied" }),
      ]),
    );
    expect(cart.lines).toMatchObject([
      { variantId: spice.id },
      { variantId: gift.id, giftOf: reached.id },
    ]);
  });

  test("a promotion counts only its own share of a paid order where promotions stack", async () => {
    const api = await shopper();
    const [one, two] = await variants(1000, 2000);
    expectDefined(one);
    expectDefined(two);
    const [small, big] = await Promise.all([
      automatic({
        kind: "AMOUNT",
        amounts: [{ currency: "EUR", value: 100, minSubtotal: 0 }],
        appliesTo: "ITEMS",
        combinable: true,
        targets: [{ variantId: one.id }],
      }),
      automatic({
        kind: "AMOUNT",
        amounts: [{ currency: "EUR", value: 500, minSubtotal: 0 }],
        appliesTo: "ITEMS",
        combinable: true,
        targets: [{ variantId: two.id }],
      }),
    ]);
    await add(api, [
      { variantId: one.id, quantity: 1 },
      { variantId: two.id, quantity: 1 },
    ]);
    const order = await checkout(api);
    expect(order).toMatchObject({ discountAmount: 600 });
    await payOrder(order, { payment_intent: `pi_${crypto.randomUUID()}` });
    expect(
      await testDb.db.query.order.findFirst({ where: { id: order.id } }),
    ).toMatchObject({ status: "PAID" });
    const stats = await Promise.all(
      [small, big].map(async ({ id }) => {
        const { data, error } = await admin.discounts({ id }).get();
        expect(error).toBeNull();
        return data?.stats.discountGiven;
      }),
    );
    expect(stats).toEqual([
      [{ currency: "EUR", amount: 100 }],
      [{ currency: "EUR", amount: 500 }],
    ]);
    await expectNoDrift(testDb);
  });

  test("a code that only stacks with another promotion is applied, not refused for taking nothing alone", async () => {
    const api = await shopper();
    const [spice] = await variants(5100);
    expectDefined(spice);
    await automatic({
      kind: "AMOUNT",
      amounts: [{ currency: "EUR", value: 200, minSubtotal: 0 }],
      appliesTo: "ITEMS",
      combinable: true,
      targets: [{ variantId: spice.id }],
    });
    const free = await withCode({
      kind: "FREE_SHIPPING",
      appliesTo: "ORDER",
      combinable: true,
    });
    const cart = await add(
      api,
      [{ variantId: spice.id, quantity: 1 }],
      free.code,
    );
    expect(cart).toMatchObject({
      blockedBy: null,
      discount: { code: free.code, problem: null },
      discountAmount: 200,
      shippingAmount: 0,
      totalAmount: 4900,
    });
    expect(await checkout(api)).toMatchObject({
      discountCode: free.code,
      totalAmount: 4900,
    });
    await expectNoDrift(testDb);
  });

  test("an automatic discount takes no codes, a BUY_GET needs a GET target, a used one cannot be deleted", async () => {
    const [spice] = await variants(1000);
    expectDefined(spice);
    const withCodes = await admin.discounts.post({
      translations: named("automatic with codes"),
      kind: "PERCENT",
      percent: 10,
      appliesTo: "ORDER",
      automatic: true,
      codes: { code: `A${randomLowerString(10).toUpperCase()}` },
    });
    expect(withCodes.status).toBe(422);
    const noGet = await admin.discounts.post({
      translations: named("buy get without get"),
      kind: "BUY_GET",
      percent: 100,
      appliesTo: "ITEMS",
      getQuantity: 1,
      automatic: true,
      targets: [{ variantId: spice.id }],
    });
    expect(noGet.status).toBe(422);
    const gift = await createTestVariant(testDb, { price: 500 });
    const halfGift = await admin.discounts.post({
      translations: named("half price gift"),
      kind: "BUY_GET",
      percent: 50,
      appliesTo: "ITEMS",
      getQuantity: 1,
      automatic: true,
      gift: true,
      targets: [
        { variantId: spice.id, role: "BUY" },
        { variantId: gift.id, role: "GET" },
      ],
    });
    expect(halfGift.status).toBe(422);
    const noBuy = await admin.discounts.post({
      translations: named("items without buy"),
      kind: "BUY_GET",
      percent: 100,
      appliesTo: "ITEMS",
      getQuantity: 1,
      automatic: true,
      targets: [{ variantId: gift.id, role: "GET" }],
    });
    expect(noBuy.status).toBe(422);
    const promo = await automatic({
      kind: "AMOUNT",
      amounts: [{ currency: "EUR", value: 100, minSubtotal: 0 }],
      appliesTo: "ITEMS",
      targets: [{ variantId: spice.id }],
    });
    const added = await admin
      .discounts({ id: promo.id })
      .codes.post({ code: `A${randomLowerString(10).toUpperCase()}` });
    expect(added.error?.value).toMatchObject({ code: "DISCOUNT_AUTOMATIC" });
    const api = await shopper();
    await add(api, [{ variantId: spice.id, quantity: 1 }]);
    await checkout(api);
    const deleted = await admin.discounts({ id: promo.id }).delete();
    expect(deleted.error?.value).toMatchObject({ code: "DISCOUNT_IN_USE" });
    await expectNoDrift(testDb);
  });

  test("a discount keeps the trigger it was created with; the database refuses codes on an automatic one", async () => {
    const [spice] = await variants(1000);
    expectDefined(spice);
    const rule = {
      kind: "AMOUNT" as const,
      amounts: [{ currency: "EUR" as const, value: 100, minSubtotal: 0 }],
      appliesTo: "ITEMS" as const,
      targets: [{ variantId: spice.id }],
    };
    const promo = await automatic(rule);
    const replaced = {
      ...rule,
      amounts: [{ currency: "EUR" as const, value: 200, minSubtotal: 0 }],
      storeIds: null,
      oncePerCustomer: false,
      active: true,
      startsAt: promo.startsAt,
      endsAt: null,
    };
    const { data: edited } = await admin
      .discounts({ id: promo.id })
      .patch(replaced, { headers: { "x-version": promo.version } });
    expect(edited).toMatchObject({
      automatic: true,
      amounts: [{ currency: "EUR", value: 200, minSubtotal: 0 }],
      version: 2,
    });
    const switched = await admin
      .discounts({ id: promo.id })
      .patch({ ...replaced, automatic: false } as typeof replaced, {
        headers: { "x-version": 2 },
      });
    expect(switched.status).toBe(422);
    const coded = await withCode(rule);
    await expect(
      (async () =>
        await testDb.db
          .update(discountTable)
          .set({ automatic: true })
          .where(eq(discountTable.id, coded.id)))(),
    ).rejects.toThrow();
    const { data } = await admin.discounts({ id: coded.id }).get();
    expect(data).toMatchObject({ automatic: false, version: 1 });
  });

  test("checkout refuses a total the customer did not see", async () => {
    const api = await shopper();
    const [spice] = await variants(1000);
    expectDefined(spice);
    const cart = await add(api, [{ variantId: spice.id, quantity: 1 }]);
    const stale = await api
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post(
        {
          ...shopPages,
          termsId,
          delivery,
          ...browserCarts.get(api),
          expected: { total: cart.totalAmount + 100, currency: cart.currency },
        },
        { query: { locale: LOCALE } },
      );
    expect(stale.error?.value).toMatchObject({ code: "PRICE_CHANGED" });
    const { data, error } = await api
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post(
        {
          ...shopPages,
          termsId,
          delivery,
          ...browserCarts.get(api),
          expected: { total: cart.totalAmount, currency: cart.currency },
        },
        { query: { locale: LOCALE } },
      );
    expect(error).toBeNull();
    expect(data?.order.totalAmount).toBe(cart.totalAmount);
    await expectNoDrift(testDb);
  });
});
