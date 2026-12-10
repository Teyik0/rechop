import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@spice-world/server/client";
import { cartRouter } from "@spice-world/server/modules/carts";
import { discountRouter } from "@spice-world/server/modules/discounts";
import type * as DiscountModel from "@spice-world/server/modules/discounts/model";
import { productsRouter } from "@spice-world/server/modules/products";
import { eq } from "drizzle-orm";

import { discountCodeTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createSessionCookie,
  createTestVariant,
  expectDefined,
  expectNoDrift,
  LOCALE,
  mockStripe,
  randomLowerString,
  shippingAddress,
  shopOrigin,
  stockOf,
} from "../utils/helper";

const admin = treaty(discountRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

const catalog = treaty(productsRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

const shopper = async () =>
  treaty(cartRouter, {
    headers: {
      cookie: await createSessionCookie(testDb, "user"),
      [PUBLIC_ORIGIN_HEADER]: shopOrigin,
    },
  });

type Shop = Awaited<ReturnType<typeof shopper>>;

const promote = async (body: Omit<DiscountModel.postBody, "name">) => {
  const { data, error } = await admin.discounts.post({
    name: `promo ${randomLowerString(6)}`,
    ...body,
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const automatic = (body: Omit<DiscountModel.postBody, "name" | "automatic">) =>
  promote({ ...body, automatic: true });

const withCode = async (
  body: Omit<DiscountModel.postBody, "name" | "codes">,
) => {
  const code = `P${randomLowerString(12).toUpperCase()}`;
  const created = await promote({ ...body, codes: { code } });
  return { ...created, code };
};

const set = async (
  api: Shop,
  lines: { variantId: string; quantity: number }[],
  discountCode?: string | null,
) => {
  const { data, error } = await api.account.cart.patch(
    { items: { add: lines }, discountCode },
    { query: { locale: LOCALE } },
  );
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const checkout = async (api: Shop) => {
  const { data, error } = await api.account.cart.checkout.post({
    shippingAddress,
    locale: LOCALE,
  });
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
      value: 10,
      appliesTo: "ITEMS",
      minQuantity: 3,
      targets: [{ variantId: spice.id }],
    });
    expect(promo).toMatchObject({ automatic: true, codes: [], state: "live" });
    const short = await set(api, [{ variantId: spice.id, quantity: 2 }]);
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
    const cart = await set(api, [{ variantId: spice.id, quantity: 1 }]);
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
      discounts: [{ discountId: promo.id, name: promo.name, amount: 300 }],
    });
    expect(stripe.coupons).toHaveBeenCalledWith(
      expect.objectContaining({ amount_off: 300, name: promo.name }),
    );
    await expectNoDrift(testDb);
  });

  test("a fixed price charges each full group of the dearest items, the rest at full price", async () => {
    const api = await shopper();
    const spices = await variants(1000, 900, 800, 700);
    const promo = await automatic({
      kind: "FIXED_PRICE",
      value: 2000,
      appliesTo: "ITEMS",
      minQuantity: 3,
      targets: spices.map(({ id }) => ({ variantId: id })),
    });
    const cart = await set(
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
      type: "BUY_GET",
      kind: "PERCENT",
      value: 100,
      appliesTo: "ITEMS",
      minQuantity: 2,
      getQuantity: 1,
      targets,
    });
    const short = await set(api, [
      { variantId: dear.id, quantity: 1 },
      { variantId: cheap.id, quantity: 1 },
    ]);
    expect(short.promotions).toMatchObject([
      { discountId: promo.id, status: "almost", missingQuantity: 1 },
    ]);
    const one = await set(api, [{ variantId: dear.id, quantity: 1 }]);
    expect(one).toMatchObject({
      subtotalAmount: 2600,
      discountAmount: 600,
      promotions: [{ status: "applied", amount: 600 }],
    });
    const two = await set(api, [{ variantId: dear.id, quantity: 3 }]);
    expect(two).toMatchObject({
      subtotalAmount: 5600,
      discountAmount: 1600,
    });
    await expectNoDrift(testDb);
  });

  test("a gift joins the order at full price, fully off, reserves its stock and stays out of the stored cart", async () => {
    const api = await shopper();
    const [spice] = await variants(1000);
    const gift = await createTestVariant(testDb, { price: 1500, stock: 5 });
    expectDefined(spice);
    const promo = await automatic({
      type: "BUY_GET",
      kind: "PERCENT",
      value: 100,
      appliesTo: "ITEMS",
      minSubtotal: 3000,
      getQuantity: 1,
      targets: [
        { variantId: spice.id, role: "BUY" },
        { variantId: gift.id, role: "GET" },
      ],
    });
    const short = await set(api, [{ variantId: spice.id, quantity: 2 }]);
    expect(short).toMatchObject({
      lines: [{ variantId: spice.id }],
      promotions: [
        { discountId: promo.id, status: "almost", missingAmount: 1000 },
      ],
    });
    const cart = await set(api, [{ variantId: spice.id, quantity: 1 }]);
    expect(cart).toMatchObject({
      subtotalAmount: 4500,
      discountAmount: 1500,
      shippingAmount: 500,
      totalAmount: 3500,
      lines: [
        { variantId: spice.id, giftOf: null, discountAmount: 0 },
        {
          id: null,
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
      type: "BUY_GET",
      kind: "PERCENT",
      value: 100,
      appliesTo: "ITEMS",
      getQuantity: 1,
      targets: [
        { variantId: spice.id, role: "BUY" },
        { variantId: gift.id, role: "GET" },
      ],
    });
    const cart = await set(api, [{ variantId: spice.id, quantity: 1 }]);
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
      value: 10,
      appliesTo: "ITEMS",
      targets,
    });
    const weak = await withCode({
      kind: "PERCENT",
      value: 5,
      appliesTo: "ITEMS",
      targets,
    });
    const cart = await set(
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
      value: 25,
      appliesTo: "ITEMS",
      targets,
    });
    const better = await set(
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
      value: 10,
      appliesTo: "ITEMS",
      combinable: true,
      targets: [{ variantId: spice.id }],
    });
    const coded = await withCode({
      kind: "AMOUNT",
      value: 500,
      appliesTo: "ORDER",
      combinable: true,
      minSubtotal: 3600,
    });
    const cart = await set(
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
    const alone = await set(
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
      value: 300,
      appliesTo: "ITEMS",
      oncePerCustomer: true,
      targets: [{ variantId: spice.id }],
    });
    await set(api, [{ variantId: spice.id, quantity: 1 }]);
    const first = await checkout(api);
    expect(first.discounts).toEqual([
      { discountId: promo.id, name: promo.name, amount: 300 },
    ]);
    const cart = await set(api, [{ variantId: spice.id, quantity: 1 }]);
    expect(cart).toMatchObject({ discountAmount: 0, promotions: [] });
    await expectNoDrift(testDb);
  });

  test("a code can give a gift: the gift line is free and the code is not refused", async () => {
    const api = await shopper();
    const [spice] = await variants(1000);
    const gift = await createTestVariant(testDb, { price: 1500, stock: 5 });
    expectDefined(spice);
    const promo = await withCode({
      type: "BUY_GET",
      kind: "PERCENT",
      value: 100,
      appliesTo: "ITEMS",
      getQuantity: 1,
      targets: [
        { variantId: spice.id, role: "BUY" },
        { variantId: gift.id, role: "GET" },
      ],
    });
    const cart = await set(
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
      value: 2,
      appliesTo: "ITEMS",
      combinable: true,
      targets: [{ variantId: spice.id }],
    });
    const cart = await set(api, [{ variantId: spice.id, quantity: 1 }]);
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
      type: "BUY_GET",
      kind: "PERCENT",
      value: 100,
      appliesTo: "ITEMS",
      getQuantity: 1,
      targets: [
        { productId: bought.productId, role: "BUY" },
        { variantId: gift.id, role: "GET" },
      ],
    });
    const removed = await catalog.products({ id: bought.productId }).delete();
    expect(removed.error).toBeNull();
    const cart = await set(api, [{ variantId: spice.id, quantity: 1 }]);
    expect(cart).toMatchObject({ discountAmount: 0, promotions: [] });
    expect(cart.lines).toHaveLength(1);
    const { data, error } = await admin.discounts({ id: promo.id }).get();
    expect(error).toBeNull();
    expect(data).toMatchObject({ state: "ended" });
    await expectNoDrift(testDb);
  });

  test("an automatic discount takes no codes, a BUY_GET needs a GET target, a used one cannot be deleted", async () => {
    const [spice] = await variants(1000);
    expectDefined(spice);
    const withCodes = await admin.discounts.post({
      name: "automatic with codes",
      kind: "PERCENT",
      value: 10,
      appliesTo: "ORDER",
      automatic: true,
      codes: { code: `A${randomLowerString(10).toUpperCase()}` },
    });
    expect(withCodes.status).toBe(422);
    const noGet = await admin.discounts.post({
      name: "buy get without get",
      type: "BUY_GET",
      kind: "PERCENT",
      value: 100,
      appliesTo: "ITEMS",
      getQuantity: 1,
      automatic: true,
      targets: [{ variantId: spice.id }],
    });
    expect(noGet.status).toBe(422);
    const gift = await createTestVariant(testDb, { price: 500 });
    const halfGift = await admin.discounts.post({
      name: "half price gift",
      type: "BUY_GET",
      kind: "PERCENT",
      value: 50,
      appliesTo: "ITEMS",
      getQuantity: 1,
      automatic: true,
      targets: [
        { variantId: spice.id, role: "BUY" },
        { variantId: gift.id, role: "GET" },
      ],
    });
    expect(halfGift.status).toBe(422);
    const noBuy = await admin.discounts.post({
      name: "items without buy",
      type: "BUY_GET",
      kind: "PERCENT",
      value: 100,
      appliesTo: "ITEMS",
      getQuantity: 1,
      automatic: true,
      targets: [{ variantId: gift.id, role: "GET" }],
    });
    expect(noBuy.status).toBe(422);
    const promo = await automatic({
      kind: "AMOUNT",
      value: 100,
      appliesTo: "ITEMS",
      targets: [{ variantId: spice.id }],
    });
    const added = await admin
      .discounts({ id: promo.id })
      .codes.post({ code: `A${randomLowerString(10).toUpperCase()}` });
    expect(added.error?.value).toMatchObject({ code: "DISCOUNT_AUTOMATIC" });
    const api = await shopper();
    await set(api, [{ variantId: spice.id, quantity: 1 }]);
    await checkout(api);
    const deleted = await admin.discounts({ id: promo.id }).delete();
    expect(deleted.error?.value).toMatchObject({ code: "DISCOUNT_IN_USE" });
    await expectNoDrift(testDb);
  });
});
