import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { discountRouter } from "@rechop/server/modules/discounts";
import type * as DiscountModel from "@rechop/server/modules/discounts/model";
import { ordersRouter } from "@rechop/server/modules/orders";
import { MAX_PRICE } from "@rechop/server/modules/price-lists/constants";
import { storeRouter } from "@rechop/server/modules/stores";
import { eq, inArray, sql } from "drizzle-orm";
import type Stripe from "stripe";

import {
  collectionProductTable,
  collectionTable,
  collectionTranslationTable,
  discountCodeTable,
  discountTable,
  inventoryTable,
  orderTable,
  productTable,
  rateLimitTable,
} from "../../drizzle/schema";
import { spiceWorldStoreId, testDb } from "../setup";
import { beforeValidation } from "../utils/address-validation";
import {
  createLinkedVariant,
  createSessionCookie,
  createShop,
  createTestStock,
  createTestVariant,
  delivery,
  deliveryTo,
  expectDefined,
  expectNoDrift,
  expireOrder,
  FR_SHIPPING,
  insertVariant,
  LOCALE,
  meetAtStripe,
  mockStripe,
  named,
  payOrder,
  placedBy,
  randomLowerString,
  refundEvent,
  runBlocked,
  sessionEvent,
  sessionOf,
  stripeAccountOf,
  waitFor,
} from "../utils/helper";
import type { Shopper } from "../utils/shoppers";
import { createShopper } from "../utils/shoppers";
import { serveDomains } from "../utils/stores";

const member = { headers: { cookie: await createSessionCookie(testDb) } };
const admin = treaty(discountRouter, member);
const { stores } = treaty(storeRouter, member);
const { orders: adminOrders } = treaty(ordersRouter, member);

describe.concurrent("Checkout with a discount code", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  const code = () => `T${randomLowerString(12).toUpperCase()}`;

  const createDiscount = async (
    rule: Omit<DiscountModel.postBody, "translations" | "codes"> &
      Partial<Pick<DiscountModel.postBody, "codes">>,
  ) => {
    const { data, error } = await admin.discounts.post({
      translations: named("test discount"),
      codes: { code: code() },
      ...rule,
    });
    expect(error).toBeNull();
    expectDefined(data);
    const [first] = data.codes;
    expectDefined(first);
    return { ...data, code: first.code, codeId: first.id };
  };

  const checkout = (
    { order }: Pick<Shopper, "order">,
    discountCode: string | undefined,
    ...items: { variantId: string; quantity: number }[]
  ) =>
    order({
      items,
      delivery,
      locale: LOCALE,
      discountCode,
    });

  const query = { query: { locale: LOCALE } };

  interface Item {
    quantity: number;
    variantId: string;
  }
  const browserCarts = new WeakMap<
    object,
    { items: Item[]; discountCode?: string }
  >();

  const fill = async (
    shopper: Pick<Shopper, "cart">,
    discountCode: string,
    item: Item,
  ) => {
    const { data, error } = await shopper.cart.quote.post(
      { items: [item], discountCode },
      query,
    );
    expect(error).toBeNull();
    expect(data?.discount).toMatchObject({ code: discountCode, problem: null });
    browserCarts.set(shopper, { items: [item], discountCode });
  };

  const payCart = (shopper: Pick<Shopper, "checkout">) =>
    shopper.checkout.post({ delivery, ...browserCarts.get(shopper) }, query);

  const refused = (problem: string) => ({
    error: { value: { code: problem } },
  });

  const couponOf = async (orderId: string) => {
    const [row] = await testDb.db
      .select({ couponId: orderTable.stripeCouponId })
      .from(orderTable)
      .where(eq(orderTable.id, orderId));
    return row?.couponId;
  };

  const placed = async (...args: Parameters<typeof checkout>) => {
    const { data } = await checkout(...args);
    expectDefined(data);
    return data.order;
  };

  const usedOf = async (codeId: string) => {
    const [row] = await testDb.db
      .select({ used: discountCodeTable.used })
      .from(discountCodeTable)
      .where(eq(discountCodeTable.id, codeId));
    return row?.used;
  };

  test("splits a percent off across the lines and charges it through a Stripe coupon", async () => {
    const shopper = await createShopper(testDb);
    const [a, b] = await Promise.all([
      createTestVariant(testDb, { price: 1999 }),
      createTestVariant(testDb, { price: 333 }),
    ]);
    const discount = await createDiscount({
      kind: "PERCENT",
      percent: 15,
      appliesTo: "ORDER",
    });
    const order = await placed(
      shopper,
      discount.code,
      { variantId: a.id, quantity: 2 },
      { variantId: b.id, quantity: 3 },
    );
    const subtotal = 1999 * 2 + 333 * 3;
    const off = Math.floor((subtotal * 15) / 100);
    expect(order).toMatchObject({
      subtotalAmount: subtotal,
      discountAmount: off,
      discountCode: discount.code,
      shippingAmount: 500,
      totalAmount: subtotal - off + 500,
    });
    expect(
      order.items.reduce((sum, item) => sum + item.discountAmount, 0),
    ).toBe(off);
    expect(stripe.coupons).toHaveBeenCalledWith(
      expect.objectContaining({
        amount_off: off,
        currency: "eur",
        name: discount.code,
      }),
      expect.objectContaining({
        stripeAccount: `acct_test_${testDb.shopOrganizationId}`,
      }),
    );
    const session = stripe.create.mock.calls
      .map(([params]) => params as Stripe.Checkout.SessionCreateParams)
      .find(({ metadata }) => metadata?.orderId === order.id);
    expect(session?.discounts).toHaveLength(1);
    expect(await usedOf(order.discountCodeId as string)).toBe(1);
    await expectNoDrift(testDb);
  });

  test("an amount off only reaches the targeted variant and never exceeds it", async () => {
    const shopper = await createShopper(testDb);
    const [target, other] = await Promise.all([
      createTestVariant(testDb, { price: 700 }),
      createTestVariant(testDb, { price: 9000 }),
    ]);
    const discount = await createDiscount({
      kind: "AMOUNT",
      amounts: [{ currency: "EUR", value: 5000, minSubtotal: 0 }],
      appliesTo: "ITEMS",
      targets: [{ variantId: target.id }],
    });
    const order = await placed(
      shopper,
      discount.code,
      { variantId: target.id, quantity: 1 },
      { variantId: other.id, quantity: 1 },
    );
    expect(order.discountAmount).toBe(700);
    expect(
      order.items.map(({ variantId, discountAmount }) => ({
        variantId,
        discountAmount,
      })),
    ).toEqual(
      expect.arrayContaining([
        { variantId: target.id, discountAmount: 700 },
        { variantId: other.id, discountAmount: 0 },
      ]),
    );
  });

  test("a full percent off covers large lines to the cent, and the gross amount stays bounded", async () => {
    const shopper = await createShopper(testDb);
    const [big, rest, priciest] = await Promise.all([
      createTestVariant(testDb, { price: 50_000_000 }),
      createTestVariant(testDb, { price: 49_999_499 }),
      createTestVariant(testDb, { price: MAX_PRICE }),
    ]);
    const discount = await createDiscount({
      kind: "PERCENT",
      percent: 100,
      appliesTo: "ORDER",
    });
    const order = await placed(
      shopper,
      discount.code,
      { variantId: big.id, quantity: 1 },
      { variantId: rest.id, quantity: 1 },
    );
    expect(order).toMatchObject({
      subtotalAmount: 99_999_499,
      discountAmount: 99_999_499,
      totalAmount: 500,
    });
    for (const item of order.items) {
      expect(item.discountAmount).toBe(item.unitPrice * item.quantity);
    }
    expect(
      await checkout(shopper, discount.code, {
        variantId: priciest.id,
        quantity: 2,
      }),
    ).toMatchObject(refused("ORDER_AMOUNT_TOO_LARGE"));
    await expectNoDrift(testDb);
  });

  test("no line gets more off than it costs, even when the off nearly covers the cart", async () => {
    const shopper = await createShopper(testDb);
    const variants = await Promise.all(
      [1000, 1000, 10].map((price) => createTestVariant(testDb, { price })),
    );
    const discount = await createDiscount({
      kind: "AMOUNT",
      amounts: [{ currency: "EUR", value: 2009, minSubtotal: 0 }],
      appliesTo: "ORDER",
    });
    const order = await placed(
      shopper,
      discount.code,
      ...variants.map(({ id }) => ({ variantId: id, quantity: 1 })),
    );
    expect(order.discountAmount).toBe(2009);
    expect(
      order.items.reduce((sum, item) => sum + item.discountAmount, 0),
    ).toBe(2009);
    for (const item of order.items) {
      expect(item.discountAmount).toBeLessThanOrEqual(
        item.unitPrice * item.quantity,
      );
    }
    await expectNoDrift(testDb);
  });

  test("reaches variants by product, category, collection and shared stock", async () => {
    const shopper = await createShopper(testDb);
    const [byProduct, byCategory, byCollection, outside] = await Promise.all(
      Array.from({ length: 4 }, () =>
        createTestVariant(testDb, { price: 2000 }),
      ),
    );
    expectDefined(byProduct);
    expectDefined(byCategory);
    expectDefined(byCollection);
    expectDefined(outside);
    const shared = await createTestStock(testDb, { onHand: 50 });
    const byStock = await createLinkedVariant(
      testDb,
      [{ inventoryId: shared.id, quantityPerUnit: 1 }],
      2000,
    );
    const [category] = await testDb.db
      .select({ id: productTable.categoryId })
      .from(productTable)
      .where(eq(productTable.id, byCategory.productId));
    expectDefined(category?.id);
    const collectionId = Bun.randomUUIDv7();
    await testDb.db.transaction(async (tx) => {
      await tx
        .insert(collectionTable)
        .values({ id: collectionId, handle: `c-${randomLowerString()}` });
      await tx.insert(collectionTranslationTable).values({
        collectionId,
        locale: LOCALE,
        name: "collection",
      });
    });
    await testDb.db.insert(collectionProductTable).values({
      collectionId,
      productId: byCollection.productId,
      position: 0,
    });
    const discount = await createDiscount({
      kind: "PERCENT",
      percent: 10,
      appliesTo: "ITEMS",
      targets: [
        { productId: byProduct.productId },
        { categoryId: category.id },
        { collectionId },
        { inventoryId: shared.id },
      ],
    });
    expect(discount.reach).toEqual({ products: 4, variants: 4 });
    const order = await placed(
      shopper,
      discount.code,
      ...[byProduct, byCategory, byCollection, byStock, outside].map(
        ({ id }) => ({ variantId: id, quantity: 1 }),
      ),
    );
    expect(
      Object.fromEntries(
        order.items.map(({ variantId, discountAmount }) => [
          variantId,
          discountAmount,
        ]),
      ),
    ).toEqual({
      [byProduct.id]: 200,
      [byCategory.id]: 200,
      [byCollection.id]: 200,
      [byStock.id]: 200,
      [outside.id]: 0,
    });
  });

  test("free shipping zeroes the shipping, and the free shipping threshold applies after the discount", async () => {
    const shopper = await createShopper(testDb);
    const [small, large] = await Promise.all([
      createTestVariant(testDb, { price: 1000 }),
      createTestVariant(testDb, { price: 5200 }),
    ]);
    const [free, percent] = await Promise.all([
      createDiscount({ kind: "FREE_SHIPPING", appliesTo: "ORDER" }),
      createDiscount({ kind: "PERCENT", percent: 10, appliesTo: "ORDER" }),
    ]);
    const [shipped, discounted] = await Promise.all([
      placed(shopper, free.code, { variantId: small.id, quantity: 1 }),
      placed(shopper, percent.code, { variantId: large.id, quantity: 1 }),
    ]);
    expect(shipped).toMatchObject({
      shippingAmount: 0,
      discountAmount: 0,
      totalAmount: 1000,
    });
    expect(discounted).toMatchObject({
      discountAmount: 520,
      shippingAmount: 500,
      totalAmount: 5200 - 520 + 500,
    });
  });

  test("refuses a code that takes nothing off the cart or leaves less than the card minimum, and never burns its use", async () => {
    const shopper = await createShopper(testDb);
    const cheap = await createTestVariant(testDb, { price: 1, stock: 100 });
    const [shipping, percent] = await Promise.all([
      createDiscount({
        kind: "FREE_SHIPPING",
        appliesTo: "ORDER",
        oncePerCustomer: true,
      }),
      createDiscount({ kind: "PERCENT", percent: 10, appliesTo: "ORDER" }),
    ]);
    const outcomes = await Promise.all([
      checkout(shopper, percent.code, { variantId: cheap.id, quantity: 1 }),
      checkout(shopper, shipping.code, { variantId: cheap.id, quantity: 99 }),
    ]);
    expect(outcomes).toMatchObject(
      Array.from({ length: 2 }, () => refused("DISCOUNT_NOT_APPLICABLE")),
    );
    expect(await testDb.db.$count(orderTable, placedBy(shopper.buyer))).toBe(0);
    expect(
      await checkout(shopper, shipping.code, {
        variantId: cheap.id,
        quantity: 100,
      }),
    ).toMatchObject({ status: 201 });
    await expectNoDrift(testDb);
  });

  test("a code the automatic free shipping already beats stays out of the order, unused", async () => {
    const [first, second] = await Promise.all([
      createShopper(testDb),
      createShopper(testDb),
    ]);
    const variant = await createTestVariant(testDb, { price: 5100 });
    const item = { variantId: variant.id, quantity: 1 };
    const [shipping, small] = await Promise.all([
      createDiscount({ kind: "FREE_SHIPPING", appliesTo: "ORDER" }),
      createDiscount({ kind: "PERCENT", percent: 5, appliesTo: "ORDER" }),
    ]);
    const orders = await Promise.all([
      placed(first, shipping.code, item),
      placed(second, small.code, item),
    ]);
    for (const order of orders) {
      expect(order).toMatchObject({
        discountCode: null,
        discountAmount: 0,
        shippingAmount: 0,
        totalAmount: 5100,
      });
    }
    expect(
      await Promise.all([usedOf(shipping.codeId), usedOf(small.codeId)]),
    ).toEqual([0, 0]);
    await expectNoDrift(testDb);
  });

  test("free shipping on a free item places a no-cost order", async () => {
    const shopper = await createShopper(testDb);
    const variant = await createTestVariant(testDb, { price: 0 });
    const discount = await createDiscount({
      kind: "FREE_SHIPPING",
      appliesTo: "ORDER",
    });
    expect(
      await placed(shopper, discount.code, {
        variantId: variant.id,
        quantity: 1,
      }),
    ).toMatchObject({ subtotalAmount: 0, shippingAmount: 0, totalAmount: 0 });
    await expectNoDrift(testDb);
  });

  test("rejects a code that does not apply, without reserving anything", async () => {
    const shopper = await createShopper(testDb);
    const [variant, untargeted] = await Promise.all([
      createTestVariant(testDb, { price: 1000 }),
      createTestVariant(testDb, { price: 1000 }),
    ]);
    const [minimum, scheduled, disabled, ended, elsewhere] = await Promise.all([
      createDiscount({
        kind: "PERCENT",
        amounts: [{ currency: "EUR", minSubtotal: 5000 }],
        percent: 10,
        appliesTo: "ORDER",
      }),
      createDiscount({
        kind: "PERCENT",
        percent: 10,
        appliesTo: "ORDER",
        startsAt: new Date(Date.now() + 86_400_000),
      }),
      createDiscount({
        kind: "PERCENT",
        percent: 10,
        appliesTo: "ORDER",
        active: false,
      }),
      createDiscount({
        kind: "PERCENT",
        percent: 10,
        appliesTo: "ORDER",
        startsAt: new Date(Date.now() - 2 * 86_400_000),
        endsAt: new Date(Date.now() - 86_400_000),
      }),
      createDiscount({
        kind: "PERCENT",
        percent: 10,
        appliesTo: "ITEMS",
        targets: [{ variantId: untargeted.id }],
      }),
    ]);
    expect([scheduled.state, disabled.state, ended.state]).toEqual([
      "scheduled",
      "disabled",
      "ended",
    ]);
    const item = { variantId: variant.id, quantity: 1 };
    const outcomes = await Promise.all(
      [
        minimum,
        scheduled,
        disabled,
        ended,
        elsewhere,
        { code: "NOSUCHCODE" },
      ].map(({ code: discountCode }) => checkout(shopper, discountCode, item)),
    );
    const invalid = refused("DISCOUNT_CODE_NOT_FOUND");
    expect(outcomes).toMatchObject([
      refused("DISCOUNT_NOT_APPLICABLE"),
      invalid,
      invalid,
      invalid,
      refused("DISCOUNT_NOT_APPLICABLE"),
      invalid,
    ]);
    expect(await testDb.db.$count(orderTable, placedBy(shopper.buyer))).toBe(0);
  });

  test("a single-use code goes to exactly one of many concurrent checkouts", async () => {
    const variant = await createTestVariant(testDb, { price: 1000, stock: 50 });
    const discount = await createDiscount({
      kind: "AMOUNT",
      amounts: [{ currency: "EUR", value: 300, minSubtotal: 0 }],
      appliesTo: "ORDER",
      codes: { code: code(), usageLimit: 1 },
    });
    const shoppers = await Promise.all(
      Array.from({ length: 6 }, () => createShopper(testDb)),
    );
    const outcomes = await Promise.all(
      shoppers.map((shopper) =>
        checkout(shopper, discount.code, {
          variantId: variant.id,
          quantity: 1,
        }),
      ),
    );
    const won = outcomes.filter(({ error }) => !error);
    expect(won).toHaveLength(1);
    expect(outcomes.filter(({ error }) => error)).toMatchObject(
      Array.from({ length: 5 }, () => refused("DISCOUNT_EXHAUSTED")),
    );
    const coupons = await Promise.all(
      stripe.coupons.mock.calls.flatMap(([params], i) =>
        (params as Stripe.CouponCreateParams).name === discount.code
          ? [stripe.coupons.mock.results[i]?.value as Promise<{ id: string }>]
          : [],
      ),
    );
    const deleted = stripe.deleteCoupon.mock.calls.map(([id]) => id);
    expect(coupons.filter(({ id }) => !deleted.includes(id))).toHaveLength(1);
    const [codeRow] = discount.codes;
    expectDefined(codeRow);
    expect(await usedOf(codeRow.id)).toBe(1);
    const read = await admin.discounts({ id: discount.id }).get();
    expect(read.error).toBeNull();
    expect(read.data).toMatchObject({ state: "used_up" });
    await expectNoDrift(testDb);
  });

  test("cancelling the pending order gives the use back exactly once, a refund does not", async () => {
    const shopper = await createShopper(testDb);
    const variant = await createTestVariant(testDb, { price: 1000 });
    const discount = await createDiscount({
      kind: "PERCENT",
      percent: 20,
      appliesTo: "ORDER",
      codes: { code: code(), usageLimit: 1 },
    });
    const item = { variantId: variant.id, quantity: 1 };
    const first = await placed(shopper, discount.code, item);
    await Promise.all(
      Array.from({ length: 3 }, async () => expireOrder(first)),
    );
    expect(await usedOf(first.discountCodeId as string)).toBe(0);
    const coupon = await couponOf(first.id);
    expect(
      stripe.deleteCoupon.mock.calls.filter(([id]) => id === coupon),
    ).toHaveLength(1);
    const second = await placed(shopper, discount.code, item);
    const paymentIntent = `pi_${crypto.randomUUID()}`;
    await payOrder(second, { payment_intent: paymentIntent });
    expect((await refundEvent(second, paymentIntent)).status).toBe(200);
    expect(await usedOf(second.discountCodeId as string)).toBe(1);
    expect(await checkout(shopper, discount.code, item)).toMatchObject(
      refused("DISCOUNT_EXHAUSTED"),
    );
    await expectNoDrift(testDb);
  });

  test("once per customer holds across every code and store of the discount, even concurrently", async () => {
    const itemsOf = async () => {
      const variants = await Promise.all(
        Array.from({ length: 4 }, () =>
          createTestVariant(testDb, { price: 1000 }),
        ),
      );
      return variants.map(({ id }) => ({ variantId: id, quantity: 1 }));
    };
    const [shopper, items, ...sisters] = await Promise.all([
      createShopper(testDb),
      itemsOf(),
      ...Array.from({ length: 3 }, async () => {
        const { handle, id } = await createShop(member.headers.cookie, {
          prices: { shareWith: spiceWorldStoreId },
        });
        const host = `${handle}.example.com`;
        await serveDomains(testDb, id, { add: [host] });
        return { id, origin: originOf(host) };
      }),
    ]);
    const discount = await createDiscount({
      kind: "PERCENT",
      percent: 10,
      appliesTo: "ORDER",
      oncePerCustomer: true,
    });
    const { data: added, error: addError } = await admin
      .discounts({ id: discount.id })
      .codes.post({ count: 3, prefix: "ONCE-", length: 8 });
    expect(addError).toBeNull();
    expectDefined(added);
    expect(added.codes).toHaveLength(4);
    const shops = [
      shopper,
      ...(await Promise.all(
        sisters.map(({ id, origin }) => shopper.shopAt(origin, id)),
      )),
    ];
    await Promise.all(
      items.map(async (item, i) => {
        const [shop, held] = [shops[i], added.codes[i]];
        expectDefined(shop);
        expectDefined(held);
        await fill(shop, held.code, item);
      }),
    );
    const outcomes = await Promise.all(shops.map(payCart));
    expect(outcomes.filter(({ error }) => !error)).toHaveLength(1);
    expect(outcomes.filter(({ error }) => error)).toMatchObject(
      Array.from({ length: 3 }, () => refused("DISCOUNT_ALREADY_USED")),
    );
    const otherShopper = await createShopper(testDb);
    expect(
      await checkout(otherShopper, discount.code, ...items.slice(0, 1)),
    ).toMatchObject({ status: 201 });
  });

  const statusOf = async (orderId: string) => {
    const [row] = await testDb.db
      .select({ status: orderTable.status })
      .from(orderTable)
      .where(eq(orderTable.id, orderId));
    return row?.status;
  };

  const overlapPaid = async (
    shopper: Pick<Shopper, "checkout">,
    expected?: { total: number; currency: "EUR" },
  ) => {
    const line1 = `${randomLowerString()} street`;
    const reached = Promise.withResolvers<void>();
    const paid = Promise.withResolvers<void>();
    beforeValidation.set(line1, () => {
      reached.resolve();
      return paid.promise;
    });
    const late = Promise.resolve(
      shopper.checkout.post(
        {
          delivery: deliveryTo({ line1 }),
          expected,
          ...browserCarts.get(shopper),
        },
        query,
      ),
    );
    await reached.promise;
    const { data } = await payCart(shopper);
    expectDefined(data);
    await payOrder(data.order);
    paid.resolve();
    return { paid: data.order, late: await late };
  };

  test("a checkout quoted after the one it overlaps was paid is told so, not that its code is used", async () => {
    const [shopper, variant, discount] = await Promise.all([
      createShopper(testDb),
      createTestVariant(testDb, { price: 1000, stock: 5 }),
      createDiscount({
        kind: "PERCENT",
        percent: 10,
        appliesTo: "ORDER",
        oncePerCustomer: true,
      }),
    ]);
    const item = { variantId: variant.id, quantity: 1 };
    await fill(shopper, discount.code, item);
    const { paid, late } = await overlapPaid(shopper);
    expect(late.status).toBe(409);
    expect(late).toMatchObject(refused("CHECKOUT_IN_PROGRESS"));
    expect(await statusOf(paid.id)).toBe("PAID");
    expect(await usedOf(discount.codeId)).toBe(1);

    const again = await checkout(shopper, discount.code, item);
    expect(again).toMatchObject(refused("DISCOUNT_ALREADY_USED"));
  });

  test("a checkout whose last code attempt went to the one it overlaps is told so, not that it tried too often", async () => {
    const [shopper, variant, discount] = await Promise.all([
      createShopper(testDb),
      createTestVariant(testDb, { price: 1000, stock: 5 }),
      createDiscount({ kind: "PERCENT", percent: 10, appliesTo: "ORDER" }),
    ]);
    await fill(shopper, discount.code, { variantId: variant.id, quantity: 1 });
    const spent = { count: 9, resetAt: sql`now() + interval '10 minutes'` };
    await testDb.db
      .insert(rateLimitTable)
      .values({ key: `discount:user:${shopper.customerId}`, ...spent })
      .onConflictDoUpdate({ target: rateLimitTable.key, set: spent });
    const { late } = await overlapPaid(shopper);
    expect(late.status).toBe(409);
    expect(late).toMatchObject(refused("CHECKOUT_IN_PROGRESS"));
    expect(
      await checkout(shopper, discount.code, {
        variantId: variant.id,
        quantity: 1,
      }),
    ).toMatchObject(refused("DISCOUNT_ATTEMPTS_EXCEEDED"));
  });

  test("a checkout whose total changed because the one it overlaps was paid is told so, not that prices moved", async () => {
    const [shopper, variant] = await Promise.all([
      createShopper(testDb),
      createTestVariant(testDb, { price: 1000, stock: 5 }),
    ]);
    const { error } = await admin.discounts.post({
      translations: named("first order"),
      automatic: true,
      kind: "PERCENT",
      percent: 10,
      appliesTo: "ITEMS",
      oncePerCustomer: true,
      targets: [{ variantId: variant.id }],
    });
    expect(error).toBeNull();
    const item = { variantId: variant.id, quantity: 1 };
    const { data: cart } = await shopper.cart.quote.post(
      { items: [item] },
      query,
    );
    expectDefined(cart);
    browserCarts.set(shopper, { items: [item] });
    const expected = { total: cart.totalAmount, currency: "EUR" as const };
    const { paid, late } = await overlapPaid(shopper, expected);
    expect(paid.totalAmount).toBe(expected.total);
    expect(late.status).toBe(409);
    expect(late).toMatchObject(refused("CHECKOUT_IN_PROGRESS"));

    const again = await shopper.checkout.post(
      { delivery, expected, items: [item] },
      query,
    );
    expect(again).toMatchObject(refused("PRICE_CHANGED"));
  });

  test("a customer back from Stripe gets their single-use code again, never from a paid session", async () => {
    const shopper = await createShopper(testDb);
    const variant = await createTestVariant(testDb, { price: 1000 });
    const discount = await createDiscount({
      kind: "PERCENT",
      percent: 10,
      appliesTo: "ORDER",
      codes: { code: code(), usageLimit: 1 },
    });
    const item = { variantId: variant.id, quantity: 1 };
    const left = await placed(shopper, discount.code, item);
    const back = await placed(shopper, discount.code, item);
    expect(stripe.statuses.get(await sessionOf(testDb, left.id))).toBe(
      "expired",
    );
    expect(await statusOf(left.id)).toBe("CANCELLED");
    expect(await usedOf(back.discountCodeId as string)).toBe(1);
    stripe.statuses.set(await sessionOf(testDb, back.id), "complete");
    expect(await checkout(shopper, discount.code, item)).toMatchObject(
      refused("CHECKOUT_IN_PROGRESS"),
    );
    expect(await statusOf(back.id)).toBe("PAID");
    expect(await usedOf(back.discountCodeId as string)).toBe(1);
    await expectNoDrift(testDb);
  });

  test("a held unit passes to the customer's new order in one step, and stays held when that order is refused", async () => {
    const [back, other] = await Promise.all([
      createShopper(testDb),
      createShopper(testDb),
    ]);
    const [last, gone] = await Promise.all([
      createTestVariant(testDb, { price: 1000, stock: 1 }),
      createTestVariant(testDb, { price: 1000, stock: 1 }),
    ]);
    const discount = await createDiscount({
      kind: "PERCENT",
      percent: 10,
      appliesTo: "ORDER",
    });
    const item = { variantId: last.id, quantity: 1 };
    const also = { variantId: gone.id, quantity: 1 };
    const left = await placed(back, discount.code, item);

    stripe.beforeExpire.set(await sessionOf(testDb, left.id), async () => {
      expect(await checkout(other, undefined, also)).toMatchObject({
        status: 201,
      });
    });
    expect(await checkout(back, undefined, item, also)).toMatchObject(
      refused("INSUFFICIENT_STOCK"),
    );
    expect(stripe.statuses.get(await sessionOf(testDb, left.id))).toBe(
      "expired",
    );
    expect(await statusOf(left.id)).toBe("PENDING");
    expect(await checkout(other, undefined, item)).toMatchObject(
      refused("INSUFFICIENT_STOCK"),
    );

    let tried = false;
    const coupon = await couponOf(left.id);
    expectDefined(coupon);
    stripe.beforeDeleteCoupon.set(coupon, async () => {
      tried = true;
      expect(await checkout(other, undefined, item)).toMatchObject(
        refused("INSUFFICIENT_STOCK"),
      );
    });
    expect(await checkout(back, undefined, item)).toMatchObject({
      status: 201,
    });
    expect(tried).toBe(true);
    expect(await statusOf(left.id)).toBe("CANCELLED");
    await expectNoDrift(testDb);
  });

  test("a code is refused for deletion, without a deadlock, while a checkout replaces the order that holds it", async () => {
    const shopper = await createShopper(testDb);
    const variant = await createTestVariant(testDb, { price: 1000 });
    const discount = await createDiscount({
      kind: "PERCENT",
      percent: 10,
      appliesTo: "ORDER",
    });
    const item = { variantId: variant.id, quantity: 1 };
    const left = await placed(shopper, discount.code, item);
    const codeId = left.discountCodeId;
    expectDefined(codeId);
    const replacing = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: inventoryTable.id })
          .from(inventoryTable)
          .where(eq(inventoryTable.id, variant.inventoryId))
          .for("update"),
      () => checkout(shopper, undefined, item),
      async () => {
        expect(
          await admin.discounts({ id: discount.id }).codes({ codeId }).delete(),
        ).toMatchObject(refused("DISCOUNT_IN_USE"));
      },
    );
    expect(replacing).toMatchObject({ status: 201 });
    expect(await statusOf(left.id)).toBe("CANCELLED");
    await expectNoDrift(testDb);
  });

  test("a cancel and a checkout on one product and one code never wait for each other", async () => {
    const [shopper, otherShopper] = await Promise.all([
      createShopper(testDb),
      createShopper(testDb),
    ]);
    const first = await createTestVariant(testDb, { price: 1000 });
    const second = await insertVariant(testDb.db, {
      productId: first.productId,
      price: 1000,
      stock: 10,
      sku: crypto.randomUUID(),
    });
    const discount = await createDiscount({
      kind: "PERCENT",
      percent: 10,
      appliesTo: "ORDER",
    });
    const left = await placed(shopper, discount.code, {
      variantId: first.id,
      quantity: 1,
    });
    let buying: ReturnType<typeof checkout> | undefined;
    const cancelled = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: productTable.id })
          .from(productTable)
          .where(eq(productTable.id, first.productId))
          .for("update"),
      () =>
        adminOrders({ id: left.id }).status.patch({
          status: "CANCELLED",
        }),
      async (tx) => {
        buying = Promise.resolve(
          checkout(otherShopper, discount.code, {
            variantId: second.id,
            quantity: 1,
          }),
        ) as ReturnType<typeof checkout>;
        await waitFor(async () => {
          const [waiting] = await tx.execute<{ count: number }>(
            sql`with held as (select pid from pg_stat_activity where pg_backend_pid() = any(pg_blocking_pids(pid)))
              select count(*)::int as count from pg_stat_activity where pid in (select pid from held) or pg_blocking_pids(pid) && array(select pid from held)`,
          );
          expect(waiting?.count).toBeGreaterThan(1);
        });
      },
    );
    expect(cancelled).toMatchObject({ data: { status: "CANCELLED" } });
    expect(await buying).toMatchObject({ status: 201 });
    await expectNoDrift(testDb);
  });

  test("a hold left in another store stays open, and keeps its code or once-per-customer use", async () => {
    const [shopper, otherShopper] = await Promise.all([
      createShopper(testDb),
      createShopper(testDb),
    ]);
    const variant = await createTestVariant(testDb, { price: 1000 });
    const item = { variantId: variant.id, quantity: 1 };
    const handle = `shop-${randomLowerString()}`;
    const { data: store, error: storeError } = await stores.post({
      name: handle,
      handle,
      locales: [LOCALE],
      defaultLocale: LOCALE,
      currency: "EUR",
      shipping: FR_SHIPPING,
      prices: { shareWith: spiceWorldStoreId },
    });
    expect(storeError).toBeNull();
    expectDefined(store);
    const host = `${handle}.example.com`;
    await serveDomains(testDb, store.id, { add: [host] });
    const elsewhere = await shopper.shopAt(originOf(host), store.id);
    const holdAndRetry = async (oncePerCustomer: boolean) => {
      const discount = await createDiscount({
        kind: "PERCENT",
        percent: 10,
        appliesTo: "ORDER",
        oncePerCustomer,
        codes: { code: code(), usageLimit: 1 },
      });
      const { data: added, error } = await admin
        .discounts({ id: discount.id })
        .codes.post({ code: code(), usageLimit: 1 });
      expect(error).toBeNull();
      expectDefined(added);
      const other = added.codes.find(({ code: one }) => one !== discount.code);
      expectDefined(other);
      const held = await placed(elsewhere, discount.code, item);
      if (!oncePerCustomer) {
        await placed(otherShopper, other.code, item);
      }
      return { held, outcome: await checkout(shopper, other.code, item) };
    };
    const shared = await holdAndRetry(false);
    expect(shared.outcome).toMatchObject(refused("DISCOUNT_EXHAUSTED"));
    expect(await statusOf(shared.held.id)).toBe("PENDING");
    const once = await holdAndRetry(true);
    expect(once.outcome).toMatchObject(refused("DISCOUNT_ALREADY_USED"));
    expect(await statusOf(once.held.id)).toBe("PENDING");
    await expectNoDrift(testDb);
  });

  test("limits code attempts per customer and minute, others untouched", async () => {
    const [shopper, otherShopper] = await Promise.all([
      createShopper(testDb),
      createShopper(testDb),
    ]);
    const variant = await createTestVariant(testDb, { price: 1000 });
    const item = { variantId: variant.id, quantity: 1 };
    const outcomes = await Promise.all(
      Array.from({ length: 11 }, () => checkout(shopper, code(), item)),
    );
    expect(outcomes.filter(({ status }) => status === 429)).toMatchObject([
      refused("DISCOUNT_ATTEMPTS_EXCEEDED"),
    ]);
    expect(await checkout(shopper, undefined, item)).toMatchObject({
      status: 201,
    });
    expect(await checkout(otherShopper, code(), item)).toMatchObject(
      refused("DISCOUNT_CODE_NOT_FOUND"),
    );
    await testDb.db
      .update(rateLimitTable)
      .set({ resetAt: sql`now()` })
      .where(eq(rateLimitTable.key, `discount:user:${shopper.customerId}`));
    const stale = `discount:ip:stale-${randomLowerString()}`;
    await testDb.db.insert(rateLimitTable).values({
      key: stale,
      count: 30,
      resetAt: sql`now() - interval '1 minute'`,
    });
    expect(await checkout(shopper, code(), item)).toMatchObject(
      refused("DISCOUNT_CODE_NOT_FOUND"),
    );
    expect(
      await testDb.db.$count(rateLimitTable, eq(rateLimitTable.key, stale)),
    ).toBe(0);
  });

  test("an expired checkout no longer holds a single-use code", async () => {
    const [shopper, otherShopper] = await Promise.all([
      createShopper(testDb),
      createShopper(testDb),
    ]);
    const variant = await createTestVariant(testDb, { price: 1000 });
    const discount = await createDiscount({
      kind: "PERCENT",
      percent: 10,
      appliesTo: "ORDER",
      codes: { code: code(), usageLimit: 1 },
    });
    const item = { variantId: variant.id, quantity: 1 };
    await fill(otherShopper, discount.code, item);
    const abandoned = await placed(shopper, discount.code, item);
    stripe.statuses.set(await sessionOf(testDb, abandoned.id), "expired");
    await testDb.db
      .update(orderTable)
      .set({ expiresAt: sql`now() - interval '1 minute'` })
      .where(eq(orderTable.id, abandoned.id));
    expect(await payCart(otherShopper)).toMatchObject({ status: 201 });
    await expectNoDrift(testDb);
  });

  test("one open checkout per customer and code: a second one waits, an abandoned one is replaced", async () => {
    const [shopper, otherShopper] = await Promise.all([
      createShopper(testDb),
      createShopper(testDb),
    ]);
    const variant = await createTestVariant(testDb, { price: 1000, stock: 50 });
    const discount = await createDiscount({
      kind: "PERCENT",
      percent: 10,
      appliesTo: "ORDER",
    });
    const item = { variantId: variant.id, quantity: 1 };
    await fill(shopper, discount.code, item);
    meetAtStripe(stripe.beforeCreate, variant.productName, 4);
    const outcomes = await Promise.all(
      Array.from({ length: 4 }, () => payCart(shopper)),
    );
    stripe.beforeCreate.delete(variant.productName);
    const held = outcomes.flatMap((outcome) =>
      outcome.data ? [outcome.data.order] : [],
    );
    expect(held).toHaveLength(1);
    for (const { error } of outcomes.filter((outcome) => outcome.error)) {
      expect(error?.status).toBe(409);
      expect(error?.value).toMatchObject({
        code: "CHECKOUT_IN_PROGRESS",
      });
    }
    await placed(otherShopper, discount.code, item);
    const [first] = held;
    expectDefined(first);
    const back = await placed(shopper, discount.code, item);
    expect(await statusOf(first.id)).toBe("CANCELLED");
    expect(await statusOf(back.id)).toBe("PENDING");
    await expectNoDrift(testDb);
  });

  test.serial(
    "an exhausted code settles only its own expired checkouts",
    async () => {
      const [shopper, otherShopper, bystander] = await Promise.all([
        createShopper(testDb),
        createShopper(testDb),
        createShopper(testDb),
      ]);
      const variant = await createTestVariant(testDb, {
        price: 1000,
        stock: 50,
      });
      const discount = await createDiscount({
        kind: "PERCENT",
        percent: 10,
        appliesTo: "ORDER",
        codes: { code: code(), usageLimit: 1 },
      });
      const item = { variantId: variant.id, quantity: 1 };
      await fill(otherShopper, discount.code, item);
      const [unrelated, holder] = await Promise.all([
        placed(bystander, undefined, item),
        placed(shopper, discount.code, item),
      ]);
      const sessions = await Promise.all(
        [unrelated, holder].map(({ id }) => sessionOf(testDb, id)),
      );
      for (const session of sessions) {
        stripe.statuses.set(session, "expired");
      }
      await testDb.db
        .update(orderTable)
        .set({ expiresAt: sql`now() - interval '1 minute'` })
        .where(inArray(orderTable.id, [unrelated.id, holder.id]));
      expect(await payCart(otherShopper)).toMatchObject({ status: 201 });
      expect(await statusOf(holder.id)).toBe("CANCELLED");
      expect(await statusOf(unrelated.id)).toBe("PENDING");
      await expectNoDrift(testDb);
    },
  );

  test("a rule changed during the checkout refuses it, a deleted one rejects its code", async () => {
    const [shopper, otherShopper] = await Promise.all([
      createShopper(testDb),
      createShopper(testDb),
    ]);
    const variant = await createTestVariant(testDb, { price: 1000, stock: 50 });
    const item = { variantId: variant.id, quantity: 1 };
    const [changed, deleted, moved, receiving] = await Promise.all([
      createDiscount({ kind: "PERCENT", percent: 10, appliesTo: "ORDER" }),
      createDiscount({ kind: "PERCENT", percent: 10, appliesTo: "ORDER" }),
      createDiscount({ kind: "PERCENT", percent: 10, appliesTo: "ORDER" }),
      createDiscount({ kind: "PERCENT", percent: 10, appliesTo: "ORDER" }),
    ]);
    const thirdShopper = await createShopper(testDb);
    const rule = (id: string) => eq(discountTable.id, id);
    const lockRule =
      (id: string) =>
      (tx: Parameters<Parameters<typeof testDb.db.transaction>[0]>[0]) =>
        tx.select().from(discountTable).where(rule(id)).for("update");
    const [repriced, gone, rehomed] = await Promise.all([
      runBlocked(
        testDb,
        lockRule(changed.id),
        () => checkout(shopper, changed.code, item),
        (tx) =>
          tx.update(discountTable).set({ percent: 20 }).where(rule(changed.id)),
      ),
      runBlocked(
        testDb,
        lockRule(deleted.id),
        () => checkout(otherShopper, deleted.code, item),
        (tx) => tx.delete(discountTable).where(rule(deleted.id)),
      ),
      runBlocked(
        testDb,
        lockRule(moved.id),
        () => checkout(thirdShopper, moved.code, item),
        (tx) =>
          tx
            .update(discountCodeTable)
            .set({ discountId: receiving.id })
            .where(eq(discountCodeTable.code, moved.code)),
      ),
    ]);
    expect(repriced).toMatchObject(refused("PRICE_CHANGED"));
    expect(gone).toMatchObject(refused("DISCOUNT_CODE_NOT_FOUND"));
    expect(rehomed).toMatchObject(refused("DISCOUNT_CODE_NOT_FOUND"));
    expect(
      await testDb.db.$count(
        orderTable,
        placedBy(
          ...[shopper, otherShopper, thirdShopper].map(({ buyer }) => buyer),
        ),
      ),
    ).toBe(0);
    await expectNoDrift(testDb);
  });

  test("marks paid only the amount the order charges, then drops its coupon", async () => {
    const shopper = await createShopper(testDb);
    const variant = await createTestVariant(testDb, { price: 2000 });
    const discount = await createDiscount({
      kind: "AMOUNT",
      amounts: [{ currency: "EUR", value: 300, minSubtotal: 0 }],
      appliesTo: "ORDER",
    });
    const order = await placed(shopper, discount.code, {
      variantId: variant.id,
      quantity: 1,
    });
    const paymentIntent = `pi_${crypto.randomUUID()}`;
    await payOrder(order, { payment_intent: paymentIntent });
    expect(await statusOf(order.id)).toBe("PAID");
    const coupon = await couponOf(order.id);
    expect(stripe.deleteCoupon).toHaveBeenCalledWith(
      coupon,
      {},
      { stripeAccount: await stripeAccountOf(testDb, order.id) },
    );
    await expectNoDrift(testDb);
  });

  test("refunds and cancels an order paid another amount, giving its code use back", async () => {
    const shopper = await createShopper(testDb);
    const variant = await createTestVariant(testDb, { price: 2000 });
    const discount = await createDiscount({
      kind: "AMOUNT",
      amounts: [{ currency: "EUR", value: 300, minSubtotal: 0 }],
      appliesTo: "ORDER",
      codes: { code: code(), usageLimit: 1 },
    });
    const order = await placed(shopper, discount.code, {
      variantId: variant.id,
      quantity: 1,
    });
    const paymentIntent = `pi_${crypto.randomUUID()}`;

    const mismatched = await sessionEvent("checkout.session.completed", order, {
      payment_intent: paymentIntent,
      amount_total: order.totalAmount + 300,
    });
    expect(mismatched.status).toBe(500);
    const onAccount = {
      stripeAccount: await stripeAccountOf(testDb, order.id),
    };
    expect(stripe.refund).toHaveBeenCalledWith(
      { payment_intent: paymentIntent },
      onAccount,
    );
    expect(await statusOf(order.id)).toBe("CANCELLED");
    expect(stripe.deleteCoupon).toHaveBeenCalledWith(
      await couponOf(order.id),
      {},
      onAccount,
    );
    const [held] = discount.codes;
    expectDefined(held);
    expect(await usedOf(held.id)).toBe(0);
    await expectNoDrift(testDb);
  });
});
