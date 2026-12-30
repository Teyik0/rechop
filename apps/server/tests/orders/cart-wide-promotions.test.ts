import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { cartRouter } from "@rechop/server/modules/carts";
import { discountRouter } from "@rechop/server/modules/discounts";

import { spiceWorldStoreId, termsId, testDb } from "../setup";
import {
  createSessionCookie,
  createTestVariant,
  delivery,
  expectDefined,
  expectNoDrift,
  LOCALE,
  mockStripe,
  named,
  shopOrigin,
  shopPages,
} from "../utils/helper";
import { shopperHeaders } from "../utils/shoppers";

const BOTH_PROMOTIONS =
  /^(?<first>Welcome|Free grinder) \+ (?<second>Welcome|Free grinder)$/u;

describe.concurrent("Cart-wide promotions", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  test("an order discount and a gift from a cart amount reach guests and shoppers alike", async () => {
    const admin = treaty(discountRouter, {
      headers: { cookie: await createSessionCookie(testDb) },
    });
    const [spice, grinder] = await Promise.all([
      createTestVariant(testDb, { price: 2000 }),
      createTestVariant(testDb, { price: 1200, stock: 3 }),
    ]);
    const [order, gift] = await Promise.all([
      admin.discounts.post({
        translations: named("Welcome"),
        kind: "PERCENT",
        percent: 10,
        appliesTo: "ORDER",
        automatic: true,
        combinable: true,
      }),
      admin.discounts.post({
        translations: named("Free grinder"),
        kind: "BUY_GET",
        amounts: [{ currency: "EUR", minSubtotal: 5000 }],
        percent: 100,
        appliesTo: "ORDER",
        automatic: true,
        combinable: true,
        getQuantity: 1,
        gift: true,
        targets: [{ variantId: grinder.id, role: "GET" }],
      }),
    ]);
    expectDefined(order.data);
    expectDefined(gift.data);
    const guest = treaty(cartRouter, {
      headers: { [PUBLIC_ORIGIN_HEADER]: shopOrigin },
    });
    const { data: quoted } = await guest
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post(
        { items: [{ variantId: spice.id, quantity: 2 }] },
        { query: { locale: LOCALE } },
      );
    expect(quoted).toMatchObject({ subtotalAmount: 4000, discountAmount: 400 });
    expect(quoted?.promotions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          discountId: order.data.id,
          status: "applied",
          amount: 400,
        }),
        expect.objectContaining({
          discountId: gift.data.id,
          status: "almost",
          missingAmount: 1000,
        }),
      ]),
    );
    const shopper = treaty(cartRouter, {
      headers: await shopperHeaders(),
    });
    const { data: cart } = await shopper
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post(
        { items: [{ variantId: spice.id, quantity: 3 }] },
        { query: { locale: LOCALE } },
      );
    expect(cart).toMatchObject({
      subtotalAmount: 7200,
      discountAmount: 600 + 1200,
      shippingAmount: 0,
      totalAmount: 5400,
      lines: [
        { variantId: spice.id, discountAmount: 600 },
        { variantId: grinder.id, giftOf: gift.data.id, discountAmount: 1200 },
      ],
    });
    const { data: placed, error } = await shopper
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post(
        {
          ...shopPages,
          termsId,
          delivery,
          items: [{ variantId: spice.id, quantity: 3 }],
        },
        { query: { locale: LOCALE } },
      );
    expect(error).toBeNull();
    expectDefined(placed);
    expect(placed.order).toMatchObject({
      discountCodeId: null,
      discountAmount: 1800,
      totalAmount: 5400,
    });
    expect(stripe.coupons).toHaveBeenCalledWith(
      expect.objectContaining({
        amount_off: 1800,
        name: expect.stringMatching(BOTH_PROMOTIONS),
      }),
      expect.objectContaining({
        stripeAccount: `acct_test_${testDb.shopOrganizationId}`,
      }),
    );
    await expectNoDrift(testDb);
  });
});
