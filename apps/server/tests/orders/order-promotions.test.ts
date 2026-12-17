import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { cartRouter } from "@rechop/server/modules/carts";
import { discountRouter } from "@rechop/server/modules/discounts";

import { spiceWorldStoreId, testDb } from "../setup";
import {
  createSessionCookie,
  createTestVariant,
  expectDefined,
  LOCALE,
  named,
  shopOrigin,
} from "../utils/helper";

describe.concurrent("Stacked order promotions", () => {
  test("an order promotion qualifies on the cart after item discounts, whatever the order the promotions were created in", async () => {
    const admin = treaty(discountRouter, {
      headers: { cookie: await createSessionCookie(testDb) },
    });
    const half = await admin.discounts.post({
      translations: named("Half off"),
      kind: "PERCENT",
      percent: 50,
      appliesTo: "ORDER",
      automatic: true,
      combinable: true,
    });
    expect(half.error).toBeNull();
    const fifth = await admin.discounts.post({
      translations: named("A fifth off from 50"),
      kind: "PERCENT",
      amounts: [{ currency: "EUR", minSubtotal: 5000 }],
      percent: 20,
      appliesTo: "ORDER",
      automatic: true,
      combinable: true,
    });
    expect(fifth.error).toBeNull();
    const spice = await createTestVariant(testDb, { price: 6000 });
    const shop = treaty(cartRouter, {
      headers: { [PUBLIC_ORIGIN_HEADER]: shopOrigin },
    });
    const { data, error } = await shop
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post(
        { items: [{ variantId: spice.id, quantity: 1 }] },
        { query: { locale: LOCALE } },
      );
    expect(error).toBeNull();
    expectDefined(data);
    expect(data).toMatchObject({
      subtotalAmount: 6000,
      discountAmount: 3600,
      shippingAmount: 500,
      totalAmount: 2900,
    });
    expect(
      data.promotions.map(({ name, status }) => ({ name, status })),
    ).toEqual(
      expect.arrayContaining([
        { name: "Half off", status: "applied" },
        { name: "A fifth off from 50", status: "applied" },
      ]),
    );
  });
});
