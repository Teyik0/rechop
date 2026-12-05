import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import type * as DiscountModel from "@spice-world/server/modules/discounts/model";
import { discountService } from "@spice-world/server/modules/discounts/service";
import { orderService } from "@spice-world/server/modules/orders/service";
import { MAX_PRICE } from "@spice-world/server/modules/products/model";
import { eq, inArray, sql } from "drizzle-orm";
import type Stripe from "stripe";

import {
  collectionProductTable,
  collectionTable,
  discountAttemptTable,
  discountCodeTable,
  discountTable,
  orderTable,
  productTable,
} from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createLinkedVariant,
  createTestStock,
  createTestUser,
  createTestVariant,
  expectDefined,
  expectNoDrift,
  mockStripe,
  randomLowerString,
  runBlocked,
  shippingAddress,
  shopOrigin,
} from "../utils/helper";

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
    rule: Omit<DiscountModel.postBody, "name" | "codes"> &
      Partial<Pick<DiscountModel.postBody, "codes">>,
  ) => {
    const created = await discountService.post({
      name: "test discount",
      codes: { code: code() },
      ...rule,
    });
    if (created instanceof Error) {
      throw created;
    }
    const [first] = created.response.codes;
    expectDefined(first);
    return { ...created.response, code: first.code };
  };

  const checkout = (
    userId: string,
    discountCode: string | undefined,
    ...items: { variantId: string; quantity: number }[]
  ) =>
    orderService.createCheckout({
      origin: shopOrigin,
      userId,
      items,
      shippingAddress,
      discountCode,
    });

  const couponOf = async (orderId: string) => {
    const [row] = await testDb.db
      .select({ couponId: orderTable.stripeCouponId })
      .from(orderTable)
      .where(eq(orderTable.id, orderId));
    return row?.couponId;
  };

  const placed = async (...args: Parameters<typeof checkout>) => {
    const result = await checkout(...args);
    if (result instanceof Error) {
      throw result;
    }
    return result.response.order;
  };

  const usedOf = async (codeId: string) => {
    const [row] = await testDb.db
      .select({ used: discountCodeTable.used })
      .from(discountCodeTable)
      .where(eq(discountCodeTable.id, codeId));
    return row?.used;
  };

  test("splits a percent off across the lines and charges it through a Stripe coupon", async () => {
    const userId = await createTestUser(testDb);
    const [a, b] = await Promise.all([
      createTestVariant(testDb, { price: 1999 }),
      createTestVariant(testDb, { price: 333 }),
    ]);
    const discount = await createDiscount({
      kind: "PERCENT",
      value: 15,
      appliesTo: "ORDER",
    });
    const order = await placed(
      userId,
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
    );
    const session = stripe.create.mock.calls
      .map(([params]) => params as Stripe.Checkout.SessionCreateParams)
      .find(({ metadata }) => metadata?.orderId === order.id);
    expect(session?.discounts).toHaveLength(1);
    expect(await usedOf(order.discountCodeId as string)).toBe(1);
    await expectNoDrift(testDb);
  });

  test("an amount off only reaches the targeted variant and never exceeds it", async () => {
    const userId = await createTestUser(testDb);
    const [target, other] = await Promise.all([
      createTestVariant(testDb, { price: 700 }),
      createTestVariant(testDb, { price: 9000 }),
    ]);
    const discount = await createDiscount({
      kind: "AMOUNT",
      value: 5000,
      appliesTo: "ITEMS",
      targets: [{ variantId: target.id }],
    });
    const order = await placed(
      userId,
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
    const userId = await createTestUser(testDb);
    const [big, rest, priciest] = await Promise.all([
      createTestVariant(testDb, { price: 50_000_000 }),
      createTestVariant(testDb, { price: 49_999_499 }),
      createTestVariant(testDb, { price: MAX_PRICE }),
    ]);
    const discount = await createDiscount({
      kind: "PERCENT",
      value: 100,
      appliesTo: "ORDER",
    });
    const order = await placed(
      userId,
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
      await checkout(userId, discount.code, {
        variantId: priciest.id,
        quantity: 2,
      }),
    ).toMatchObject({ code: "ORDER_AMOUNT_TOO_LARGE" });
    await expectNoDrift(testDb);
  });

  test("no line gets more off than it costs, even when the off nearly covers the cart", async () => {
    const userId = await createTestUser(testDb);
    const variants = await Promise.all(
      [1000, 1000, 10].map((price) => createTestVariant(testDb, { price })),
    );
    const discount = await createDiscount({
      kind: "AMOUNT",
      value: 2009,
      appliesTo: "ORDER",
    });
    const order = await placed(
      userId,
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
    const userId = await createTestUser(testDb);
    const [byProduct, byCategory, byCollection, outside] = await Promise.all(
      Array.from({ length: 4 }, () =>
        createTestVariant(testDb, { price: 1000 }),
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
      1000,
    );
    const [category] = await testDb.db
      .select({ id: productTable.categoryId })
      .from(productTable)
      .where(eq(productTable.id, byCategory.productId));
    expectDefined(category);
    const collectionId = Bun.randomUUIDv7();
    await testDb.db.insert(collectionTable).values({
      id: collectionId,
      handle: `c-${randomLowerString()}`,
      name: "collection",
    });
    await testDb.db.insert(collectionProductTable).values({
      collectionId,
      productId: byCollection.productId,
      position: 0,
    });
    const discount = await createDiscount({
      kind: "PERCENT",
      value: 10,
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
      userId,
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
      [byProduct.id]: 100,
      [byCategory.id]: 100,
      [byCollection.id]: 100,
      [byStock.id]: 100,
      [outside.id]: 0,
    });
  });

  test("free shipping zeroes the shipping, and the free shipping threshold applies after the discount", async () => {
    const userId = await createTestUser(testDb);
    const [small, large] = await Promise.all([
      createTestVariant(testDb, { price: 1000 }),
      createTestVariant(testDb, { price: 5200 }),
    ]);
    const [free, percent] = await Promise.all([
      createDiscount({ kind: "FREE_SHIPPING", appliesTo: "ORDER" }),
      createDiscount({ kind: "PERCENT", value: 10, appliesTo: "ORDER" }),
    ]);
    const [shipped, discounted] = await Promise.all([
      placed(userId, free.code, { variantId: small.id, quantity: 1 }),
      placed(userId, percent.code, { variantId: large.id, quantity: 1 }),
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
    const userId = await createTestUser(testDb);
    const [free, cheap, threshold] = await Promise.all([
      createTestVariant(testDb, { price: 5200 }),
      createTestVariant(testDb, { price: 1, stock: 100 }),
      createTestVariant(testDb, { price: 5100 }),
    ]);
    const [shipping, percent, small] = await Promise.all([
      createDiscount({
        kind: "FREE_SHIPPING",
        appliesTo: "ORDER",
        oncePerCustomer: true,
      }),
      createDiscount({ kind: "PERCENT", value: 10, appliesTo: "ORDER" }),
      createDiscount({ kind: "PERCENT", value: 5, appliesTo: "ORDER" }),
    ]);
    const outcomes = await Promise.all([
      checkout(userId, shipping.code, { variantId: free.id, quantity: 1 }),
      checkout(userId, percent.code, { variantId: cheap.id, quantity: 1 }),
      checkout(userId, small.code, { variantId: threshold.id, quantity: 1 }),
    ]);
    expect(outcomes).toMatchObject(
      Array.from({ length: 3 }, () => ({ code: "DISCOUNT_NOT_APPLICABLE" })),
    );
    expect(
      await testDb.db.$count(orderTable, eq(orderTable.userId, userId)),
    ).toBe(0);
    expect(
      await checkout(userId, shipping.code, {
        variantId: cheap.id,
        quantity: 1,
      }),
    ).toMatchObject({ code: "DISCOUNT_NOT_APPLICABLE" });
    expect(
      await checkout(userId, shipping.code, {
        variantId: cheap.id,
        quantity: 50,
      }),
    ).not.toBeInstanceOf(Error);
    await expectNoDrift(testDb);
  });

  test("free shipping on a free item places a no-cost order", async () => {
    const userId = await createTestUser(testDb);
    const variant = await createTestVariant(testDb, { price: 0 });
    const discount = await createDiscount({
      kind: "FREE_SHIPPING",
      appliesTo: "ORDER",
    });
    expect(
      await placed(userId, discount.code, {
        variantId: variant.id,
        quantity: 1,
      }),
    ).toMatchObject({ subtotalAmount: 0, shippingAmount: 0, totalAmount: 0 });
    await expectNoDrift(testDb);
  });

  test("rejects a code that does not apply, without reserving anything", async () => {
    const userId = await createTestUser(testDb);
    const [variant, untargeted] = await Promise.all([
      createTestVariant(testDb, { price: 1000 }),
      createTestVariant(testDb, { price: 1000 }),
    ]);
    const [minimum, scheduled, disabled, ended, elsewhere] = await Promise.all([
      createDiscount({
        kind: "PERCENT",
        value: 10,
        appliesTo: "ORDER",
        minSubtotal: 5000,
      }),
      createDiscount({
        kind: "PERCENT",
        value: 10,
        appliesTo: "ORDER",
        startsAt: new Date(Date.now() + 86_400_000),
      }),
      createDiscount({
        kind: "PERCENT",
        value: 10,
        appliesTo: "ORDER",
        active: false,
      }),
      createDiscount({
        kind: "PERCENT",
        value: 10,
        appliesTo: "ORDER",
        startsAt: new Date(Date.now() - 2 * 86_400_000),
        endsAt: new Date(Date.now() - 86_400_000),
      }),
      createDiscount({
        kind: "PERCENT",
        value: 10,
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
      ].map(({ code: discountCode }) => checkout(userId, discountCode, item)),
    );
    const invalid = { code: "DISCOUNT_CODE_NOT_FOUND" };
    expect(outcomes).toMatchObject([
      { code: "DISCOUNT_NOT_APPLICABLE" },
      invalid,
      invalid,
      invalid,
      { code: "DISCOUNT_NOT_APPLICABLE" },
      invalid,
    ]);
    expect(
      await testDb.db.$count(orderTable, eq(orderTable.userId, userId)),
    ).toBe(0);
  });

  test("a single-use code goes to exactly one of many concurrent checkouts", async () => {
    const variant = await createTestVariant(testDb, { price: 1000, stock: 50 });
    const discount = await createDiscount({
      kind: "AMOUNT",
      value: 300,
      appliesTo: "ORDER",
      codes: { code: code(), usageLimit: 1 },
    });
    const users = await Promise.all(
      Array.from({ length: 6 }, () => createTestUser(testDb)),
    );
    const outcomes = await Promise.all(
      users.map((userId) =>
        checkout(userId, discount.code, {
          variantId: variant.id,
          quantity: 1,
        }),
      ),
    );
    const won = outcomes.filter((outcome) => !(outcome instanceof Error));
    expect(won).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome instanceof Error)).toEqual(
      Array.from({ length: 5 }, () =>
        expect.objectContaining({ code: "DISCOUNT_EXHAUSTED" }),
      ),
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
    expect(
      (await discountService.getById({ id: discount.id })) as {
        state: string;
      },
    ).toMatchObject({ state: "used_up" });
    await expectNoDrift(testDb);
  });

  test("cancelling the pending order gives the use back exactly once, a refund does not", async () => {
    const userId = await createTestUser(testDb);
    const variant = await createTestVariant(testDb, { price: 1000 });
    const discount = await createDiscount({
      kind: "PERCENT",
      value: 20,
      appliesTo: "ORDER",
      codes: { code: code(), usageLimit: 1 },
    });
    const item = { variantId: variant.id, quantity: 1 };
    const first = await placed(userId, discount.code, item);
    await Promise.all(
      Array.from({ length: 3 }, () =>
        orderService.cancelPending(first.stripeSessionId, first.id),
      ),
    );
    expect(await usedOf(first.discountCodeId as string)).toBe(0);
    const coupon = await couponOf(first.id);
    expect(
      stripe.deleteCoupon.mock.calls.filter(([id]) => id === coupon),
    ).toHaveLength(1);
    const second = await placed(userId, discount.code, item);
    const paymentIntent = `pi_${crypto.randomUUID()}`;
    await orderService.handleOrderPaid(
      second.stripeSessionId,
      second.id,
      paymentIntent,
      second.totalAmount,
    );
    await orderService.handleOrderRefunded(paymentIntent);
    expect(await usedOf(second.discountCodeId as string)).toBe(1);
    expect(await checkout(userId, discount.code, item)).toMatchObject({
      code: "DISCOUNT_EXHAUSTED",
    });
    await expectNoDrift(testDb);
  });

  test("once per customer holds across every code of the discount, even concurrently", async () => {
    const userId = await createTestUser(testDb);
    const variants = await Promise.all(
      Array.from({ length: 4 }, () =>
        createTestVariant(testDb, { price: 1000 }),
      ),
    );
    const discount = await createDiscount({
      kind: "PERCENT",
      value: 10,
      appliesTo: "ORDER",
      oncePerCustomer: true,
    });
    const added = await discountService.addCodes({
      id: discount.id,
      count: 3,
      prefix: "ONCE-",
      length: 8,
    });
    if (added instanceof Error) {
      throw added;
    }
    expect(added.codes).toHaveLength(4);
    const outcomes = await Promise.all(
      added.codes.map(({ code: discountCode }, i) =>
        checkout(userId, discountCode, {
          variantId: variants[i]?.id as string,
          quantity: 1,
        }),
      ),
    );
    expect(
      outcomes.filter((outcome) => !(outcome instanceof Error)),
    ).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome instanceof Error)).toEqual(
      Array.from({ length: 3 }, () =>
        expect.objectContaining({ code: "DISCOUNT_ALREADY_USED" }),
      ),
    );
    const otherUser = await createTestUser(testDb);
    expect(
      await checkout(otherUser, discount.code, {
        variantId: variants[0]?.id as string,
        quantity: 1,
      }),
    ).not.toBeInstanceOf(Error);
  });

  const abandon = async (orderId: string) =>
    await testDb.db
      .update(orderTable)
      .set({ createdAt: sql`now() - interval '1 minute'` })
      .where(eq(orderTable.id, orderId));

  const statusOf = async (orderId: string) => {
    const [row] = await testDb.db
      .select({ status: orderTable.status })
      .from(orderTable)
      .where(eq(orderTable.id, orderId));
    return row?.status;
  };

  test("a customer back from Stripe gets their single-use code again, never from a fresh or paid session", async () => {
    const userId = await createTestUser(testDb);
    const variant = await createTestVariant(testDb, { price: 1000 });
    const discount = await createDiscount({
      kind: "PERCENT",
      value: 10,
      appliesTo: "ORDER",
      codes: { code: code(), usageLimit: 1 },
    });
    const item = { variantId: variant.id, quantity: 1 };
    const left = await placed(userId, discount.code, item);
    expect(await checkout(userId, discount.code, item)).toMatchObject({
      code: "DISCOUNT_EXHAUSTED",
    });
    expect(await statusOf(left.id)).toBe("PENDING");
    await abandon(left.id);
    const back = await placed(userId, discount.code, item);
    expect(stripe.statuses.get(left.stripeSessionId)).toBe("expired");
    expect(await statusOf(left.id)).toBe("CANCELLED");
    expect(await usedOf(back.discountCodeId as string)).toBe(1);
    stripe.statuses.set(back.stripeSessionId, "complete");
    await abandon(back.id);
    expect(await checkout(userId, discount.code, item)).toMatchObject({
      code: "DISCOUNT_EXHAUSTED",
    });
    expect(await statusOf(back.id)).toBe("PENDING");
    await expectNoDrift(testDb);
  });

  test("another code of the discount releases a hold only when the discount is once per customer", async () => {
    const [userId, otherUser] = await Promise.all([
      createTestUser(testDb),
      createTestUser(testDb),
    ]);
    const variant = await createTestVariant(testDb, { price: 1000 });
    const item = { variantId: variant.id, quantity: 1 };
    const holdAndRetry = async (oncePerCustomer: boolean) => {
      const discount = await createDiscount({
        kind: "PERCENT",
        value: 10,
        appliesTo: "ORDER",
        oncePerCustomer,
        codes: { code: code(), usageLimit: 1 },
      });
      const added = await discountService.addCodes({
        id: discount.id,
        code: code(),
        usageLimit: 1,
      });
      if (added instanceof Error) {
        throw added;
      }
      const other = added.codes.find(({ code: one }) => one !== discount.code);
      expectDefined(other);
      const held = await placed(userId, discount.code, item);
      await abandon(held.id);
      if (!oncePerCustomer) {
        await placed(otherUser, other.code, item);
      }
      return { held, outcome: await checkout(userId, other.code, item) };
    };
    const shared = await holdAndRetry(false);
    expect(shared.outcome).toMatchObject({ code: "DISCOUNT_EXHAUSTED" });
    expect(await statusOf(shared.held.id)).toBe("PENDING");
    const once = await holdAndRetry(true);
    expect(once.outcome).not.toBeInstanceOf(Error);
    expect(await statusOf(once.held.id)).toBe("CANCELLED");
    await expectNoDrift(testDb);
  });

  test("limits code attempts per customer and minute, others untouched", async () => {
    const [userId, otherUser] = await Promise.all([
      createTestUser(testDb),
      createTestUser(testDb),
    ]);
    const variant = await createTestVariant(testDb, { price: 1000 });
    const item = { variantId: variant.id, quantity: 1 };
    const outcomes = await Promise.all(
      Array.from({ length: 11 }, () => checkout(userId, code(), item)),
    );
    expect(
      outcomes.filter(
        (outcome) =>
          outcome instanceof Error &&
          (outcome as { code?: string }).code === "DISCOUNT_ATTEMPTS_EXCEEDED",
      ),
    ).toHaveLength(1);
    expect(await checkout(userId, undefined, item)).not.toBeInstanceOf(Error);
    expect(await checkout(otherUser, code(), item)).toMatchObject({
      code: "DISCOUNT_CODE_NOT_FOUND",
    });
    await testDb.db
      .update(discountAttemptTable)
      .set({ resetAt: sql`now()` })
      .where(eq(discountAttemptTable.key, `user:${userId}`));
    const stale = `ip:stale-${randomLowerString()}`;
    await testDb.db.insert(discountAttemptTable).values({
      key: stale,
      count: 30,
      resetAt: sql`now() - interval '1 minute'`,
    });
    expect(await checkout(userId, code(), item)).toMatchObject({
      code: "DISCOUNT_CODE_NOT_FOUND",
    });
    expect(
      await testDb.db.$count(
        discountAttemptTable,
        eq(discountAttemptTable.key, stale),
      ),
    ).toBe(0);
  });

  test("an expired checkout no longer holds a single-use code", async () => {
    const [userId, otherUser] = await Promise.all([
      createTestUser(testDb),
      createTestUser(testDb),
    ]);
    const variant = await createTestVariant(testDb, { price: 1000 });
    const discount = await createDiscount({
      kind: "PERCENT",
      value: 10,
      appliesTo: "ORDER",
      codes: { code: code(), usageLimit: 1 },
    });
    const item = { variantId: variant.id, quantity: 1 };
    const abandoned = await placed(userId, discount.code, item);
    stripe.statuses.set(abandoned.stripeSessionId, "expired");
    await testDb.db
      .update(orderTable)
      .set({ expiresAt: sql`now() - interval '1 minute'` })
      .where(eq(orderTable.id, abandoned.id));
    await placed(otherUser, discount.code, item);
    await expectNoDrift(testDb);
  });

  test("one open checkout per customer and code: a second one waits, an abandoned one is replaced", async () => {
    const [userId, otherUser] = await Promise.all([
      createTestUser(testDb),
      createTestUser(testDb),
    ]);
    const variant = await createTestVariant(testDb, { price: 1000, stock: 50 });
    const discount = await createDiscount({
      kind: "PERCENT",
      value: 10,
      appliesTo: "ORDER",
    });
    const item = { variantId: variant.id, quantity: 1 };
    const outcomes = await Promise.all(
      Array.from({ length: 4 }, () => checkout(userId, discount.code, item)),
    );
    const held = outcomes.flatMap((outcome) =>
      outcome instanceof Error ? [] : [outcome.response.order],
    );
    expect(held).toHaveLength(1);
    expect(outcomes.filter((outcome) => outcome instanceof Error)).toEqual(
      Array.from({ length: 3 }, () =>
        expect.objectContaining({ code: "DISCOUNT_HELD" }),
      ),
    );
    await placed(otherUser, discount.code, item);
    const [first] = held;
    expectDefined(first);
    await abandon(first.id);
    const back = await placed(userId, discount.code, item);
    expect(await statusOf(first.id)).toBe("CANCELLED");
    expect(await statusOf(back.id)).toBe("PENDING");
    await expectNoDrift(testDb);
  });

  test("limits code attempts per IP across customers", async () => {
    const users = await Promise.all(
      Array.from({ length: 4 }, () => createTestUser(testDb)),
    );
    const variant = await createTestVariant(testDb, { price: 1000 });
    const ip = `198.51.100.${Math.floor(Math.random() * 254) + 1}-${randomLowerString(6)}`;
    const attempt = (userId: string, from: string) =>
      orderService.createCheckout({
        origin: shopOrigin,
        userId,
        ip: from,
        items: [{ variantId: variant.id, quantity: 1 }],
        shippingAddress,
        discountCode: code(),
      });
    const outcomes = await Promise.all(
      users.flatMap((userId) =>
        Array.from({ length: 8 }, () => attempt(userId, ip)),
      ),
    );
    const codes = outcomes.map(
      (outcome) => (outcome as { code?: string }).code,
    );
    expect(
      codes.filter((one) => one === "DISCOUNT_ATTEMPTS_EXCEEDED"),
    ).toHaveLength(2);
    expect(
      codes.filter((one) => one === "DISCOUNT_CODE_NOT_FOUND"),
    ).toHaveLength(30);
    expect(
      await attempt(await createTestUser(testDb), `${ip}-other`),
    ).toMatchObject({ code: "DISCOUNT_CODE_NOT_FOUND" });
  });

  test("an exhausted code settles only its own expired checkouts", async () => {
    const [userId, otherUser] = await Promise.all([
      createTestUser(testDb),
      createTestUser(testDb),
    ]);
    const variant = await createTestVariant(testDb, { price: 1000, stock: 50 });
    const discount = await createDiscount({
      kind: "PERCENT",
      value: 10,
      appliesTo: "ORDER",
      codes: { code: code(), usageLimit: 1 },
    });
    const item = { variantId: variant.id, quantity: 1 };
    const [unrelated, holder] = await Promise.all([
      placed(userId, undefined, item),
      placed(userId, discount.code, item),
    ]);
    for (const order of [unrelated, holder]) {
      stripe.statuses.set(order.stripeSessionId, "expired");
    }
    await testDb.db
      .update(orderTable)
      .set({ expiresAt: sql`now() - interval '1 minute'` })
      .where(inArray(orderTable.id, [unrelated.id, holder.id]));
    await placed(otherUser, discount.code, item);
    expect(await statusOf(holder.id)).toBe("CANCELLED");
    expect(await statusOf(unrelated.id)).toBe("PENDING");
    await expectNoDrift(testDb);
  });

  test("a rule changed during the checkout refuses it, a deleted one rejects its code", async () => {
    const [userId, otherUser] = await Promise.all([
      createTestUser(testDb),
      createTestUser(testDb),
    ]);
    const variant = await createTestVariant(testDb, { price: 1000, stock: 50 });
    const item = { variantId: variant.id, quantity: 1 };
    const [changed, deleted, moved, receiving] = await Promise.all([
      createDiscount({ kind: "PERCENT", value: 10, appliesTo: "ORDER" }),
      createDiscount({ kind: "PERCENT", value: 10, appliesTo: "ORDER" }),
      createDiscount({ kind: "PERCENT", value: 10, appliesTo: "ORDER" }),
      createDiscount({ kind: "PERCENT", value: 10, appliesTo: "ORDER" }),
    ]);
    const thirdUser = await createTestUser(testDb);
    const rule = (id: string) => eq(discountTable.id, id);
    const lockRule =
      (id: string) =>
      (tx: Parameters<Parameters<typeof testDb.db.transaction>[0]>[0]) =>
        tx.select().from(discountTable).where(rule(id)).for("update");
    const [repriced, gone, rehomed] = await Promise.all([
      runBlocked(
        testDb,
        lockRule(changed.id),
        () => checkout(userId, changed.code, item),
        (tx) =>
          tx.update(discountTable).set({ value: 20 }).where(rule(changed.id)),
      ),
      runBlocked(
        testDb,
        lockRule(deleted.id),
        () => checkout(otherUser, deleted.code, item),
        (tx) => tx.delete(discountTable).where(rule(deleted.id)),
      ),
      runBlocked(
        testDb,
        lockRule(moved.id),
        () => checkout(thirdUser, moved.code, item),
        (tx) =>
          tx
            .update(discountCodeTable)
            .set({ discountId: receiving.id })
            .where(eq(discountCodeTable.code, moved.code)),
      ),
    ]);
    expect(repriced).toMatchObject({ code: "PRICE_CHANGED" });
    expect(gone).toMatchObject({ code: "DISCOUNT_CODE_NOT_FOUND" });
    expect(rehomed).toMatchObject({ code: "DISCOUNT_CODE_NOT_FOUND" });
    expect(
      await testDb.db.$count(
        orderTable,
        inArray(orderTable.userId, [userId, otherUser, thirdUser]),
      ),
    ).toBe(0);
    await expectNoDrift(testDb);
  });

  test("marks paid only the amount the order charges, then drops its coupon", async () => {
    const userId = await createTestUser(testDb);
    const variant = await createTestVariant(testDb, { price: 2000 });
    const discount = await createDiscount({
      kind: "AMOUNT",
      value: 300,
      appliesTo: "ORDER",
    });
    const order = await placed(userId, discount.code, {
      variantId: variant.id,
      quantity: 1,
    });
    const paymentIntent = `pi_${crypto.randomUUID()}`;
    const pay = (amount: number) =>
      orderService.handleOrderPaid(
        order.stripeSessionId,
        order.id,
        paymentIntent,
        amount,
      );
    expect(await pay(order.totalAmount)).toMatchObject({ status: "PAID" });
    const coupon = await couponOf(order.id);
    expect(stripe.deleteCoupon).toHaveBeenCalledWith(coupon);
    await expectNoDrift(testDb);
  });

  test("refunds and cancels an order paid another amount, giving its code use back", async () => {
    const userId = await createTestUser(testDb);
    const variant = await createTestVariant(testDb, { price: 2000 });
    const discount = await createDiscount({
      kind: "AMOUNT",
      value: 300,
      appliesTo: "ORDER",
      codes: { code: code(), usageLimit: 1 },
    });
    const order = await placed(userId, discount.code, {
      variantId: variant.id,
      quantity: 1,
    });
    const paymentIntent = `pi_${crypto.randomUUID()}`;

    expect(
      await orderService.handleOrderPaid(
        order.stripeSessionId,
        order.id,
        paymentIntent,
        order.totalAmount + 300,
      ),
    ).toMatchObject({ code: "PAYMENT_AMOUNT_MISMATCH" });
    expect(stripe.refund).toHaveBeenCalledWith({
      payment_intent: paymentIntent,
    });
    expect(await statusOf(order.id)).toBe("CANCELLED");
    expect(stripe.deleteCoupon).toHaveBeenCalledWith(await couponOf(order.id));
    const [held] = discount.codes;
    expectDefined(held);
    expect(await usedOf(held.id)).toBe(0);
    await expectNoDrift(testDb);
  });
});
