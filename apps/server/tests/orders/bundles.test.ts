import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { stripeClient } from "@rechop/server/lib/stripe";
import { discountRouter } from "@rechop/server/modules/discounts";
import { fulfillmentRouter } from "@rechop/server/modules/fulfillments";
import { ordersRouter } from "@rechop/server/modules/orders";
import { productsRouter } from "@rechop/server/modules/products";
import * as authPlugin from "@rechop/server/plugins/auth.plugin";

import { priced, testDb } from "../setup";
import {
  createSessionCookie,
  createShopper,
  createTestStock,
  createTestVariant,
  expectDefined,
  expectNoDrift,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  randomLowerString,
  seenByStaff,
  shippingAddress,
  stockOf,
  translated,
} from "../utils/helper";

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const productsApi = treaty(productsRouter, { headers });
const ordersApi = treaty(ordersRouter, { headers });
const { fulfillments } = treaty(fulfillmentRouter, { headers });
const discountsApi = treaty(discountRouter, { headers });
const cumin = `${import.meta.dir}/../public/cumin.webp`;

const inventory = async (id: string) => {
  const row = await testDb.db.query.inventory.findFirst({ where: { id } });
  expectDefined(row);
  return { onHand: row.onHand, reserved: row.reserved };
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

const sessionOf = (order: {
  id: string;
  stripeSessionId: string;
  totalAmount: number;
}) => ({
  id: order.stripeSessionId,
  metadata: { orderId: order.id },
  payment_status: "paid",
  payment_intent: `pi_${order.id}`,
  amount_total: order.totalAmount,
});

describe.concurrent("Checkout of a pack", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  const setup = async (price = 1000) => {
    const [a, b] = await Promise.all([
      createTestVariant(testDb, { price: 400, stock: 10 }),
      createTestVariant(testDb, { price: 700, stock: 8 }),
    ]);
    const box = await createTestStock(testDb, { onHand: 5 });
    const { data, error } = await productsApi.products.post({
      kind: "BUNDLE",
      translations: translated(`pack ${randomLowerString(8)}`),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(cumin) }],
      variants: [
        {
          prices: priced(price),
          names: named("tasting box"),
          slots: [
            { quantity: 2, options: [{ variantId: a.id }] },
            { quantity: 1, options: [{ variantId: b.id }] },
            { quantity: 1, options: [{ inventoryId: box.id }] },
          ],
        },
      ],
    });
    expect(error).toBeNull();
    expectDefined(data);
    const [variant] = data.variants;
    expectDefined(variant);
    return { a, b, box, pack: data, variant };
  };

  const placed = async (
    items: { variantId: string; quantity: number }[],
    discountCode?: string,
  ) => {
    const shopper = await createShopper(testDb);
    const { data, error } = await shopper.orders.checkout.post({
      items,
      shippingAddress,
      locale: LOCALE,
      discountCode,
    });
    expect(error).toBeNull();
    expectDefined(data);
    return data.order;
  };

  test("writes the pack line with one child line per slot, and reserves their stock", async () => {
    const { a, b, box, pack, variant } = await setup(1001);
    const order = await placed([{ variantId: variant.id, quantity: 2 }]);
    expect(order.items).toHaveLength(1);
    const [line] = order.items;
    expectDefined(line);
    expect(line).toMatchObject({
      productId: pack.id,
      variantId: variant.id,
      variantName: "tasting box",
      quantity: 2,
      unitPrice: 1001,
      totalPrice: 2002,
      children: [
        { variantId: a.id, quantity: 4, unitPrice: 400, totalPrice: 1600 },
        { variantId: b.id, quantity: 2, unitPrice: 700, totalPrice: 1400 },
        {
          variantId: null,
          productName: box.name,
          quantity: 2,
          unitPrice: 0,
          allocatedAmount: 0,
        },
      ],
    });
    const shares = line.children.map(({ allocatedAmount }) => allocatedAmount);
    expect(shares.reduce((sum, share) => sum + share, 0)).toBe(2002);
    expect(shares).toEqual([1068, 934, 0]);
    expect(order.subtotalAmount).toBe(2002);

    expect(await stockOf(testDb, a.id)).toBe(6);
    expect(await stockOf(testDb, b.id)).toBe(6);
    expect(await inventory(box.id)).toEqual({ onHand: 5, reserved: 2 });

    const { data: read } = await ordersApi.orders({ id: order.id }).get();
    expect(read?.items).toEqual(seenByStaff(order).items);
    await expectNoDrift(testDb);
  });

  test("stores a child line whose value passes the 32-bit range", async () => {
    const spice = await createTestVariant(testDb, {
      price: 25_000,
      stock: 100_000,
    });
    const { data: pack, error } = await productsApi.products.post({
      kind: "BUNDLE",
      translations: translated(`pack ${randomLowerString(8)}`),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(cumin) }],
      variants: [
        {
          prices: priced(1000),
          names: named("bulk box"),
          slots: [{ quantity: 100, options: [{ variantId: spice.id }] }],
        },
      ],
    });
    expect(error).toBeNull();
    const variant = pack?.variants[0];
    expectDefined(variant);
    const order = await placed([{ variantId: variant.id, quantity: 1000 }]);
    expect(order.items[0]).toMatchObject({
      totalPrice: 1_000_000,
      children: [
        {
          variantId: spice.id,
          quantity: 100_000,
          totalPrice: 2_500_000_000,
          allocatedAmount: 1_000_000,
        },
      ],
    });
    expect(await stockOf(testDb, spice.id)).toBe(0);
    await expectNoDrift(testDb);
  });

  test("writes the child lines in the pack's slot order", async () => {
    const { a, b, box, pack, variant } = await setup();
    const [first, second, third] = "slots" in variant ? variant.slots : [];
    expectDefined(first);
    expectDefined(second);
    expectDefined(third);
    const { error } = await productsApi.products({ id: pack.id }).patch(
      {
        variants: {
          update: [
            { id: variant.id, slotIds: [third.id, second.id, first.id] },
          ],
        },
      },
      { headers: { "x-version": pack.version } },
    );
    expect(error).toBeNull();
    const order = await placed([{ variantId: variant.id, quantity: 1 }]);
    expect(order.items[0]?.children).toMatchObject([
      { variantId: null, productName: box.name },
      { variantId: b.id },
      { variantId: a.id },
    ]);
    await expectNoDrift(testDb);
  });

  test("turns a pack low once its checkout takes a component under its threshold", async () => {
    const { a, pack, variant } = await setup();
    const { data: owner } = await productsApi
      .products({ id: a.productId })
      .get({ query: { locale: LOCALE } });
    expectDefined(owner);
    const { error } = await productsApi.products({ id: a.productId }).patch(
      { inventories: { update: [{ id: a.inventoryId, lowStockAt: 7 }] } },
      {
        headers: {
          "x-version": "version" in owner ? owner.version : 0,
        },
      },
    );
    expect(error).toBeNull();
    const lowPacks = async () => {
      const { data } = await productsApi.products.get({
        query: { locale: LOCALE, kind: "BUNDLE", stock: "low", take: 100 },
      });
      return data?.map(({ id }) => id);
    };
    expect(await lowPacks()).not.toContain(pack.id);
    await placed([{ variantId: variant.id, quantity: 2 }]);
    expect(await lowPacks()).toContain(pack.id);
    await expectNoDrift(testDb);
  });

  test("releases the stock of a cancelled pack order", async () => {
    const { a, box, variant } = await setup();
    const order = await placed([{ variantId: variant.id, quantity: 1 }]);
    expect(await stockOf(testDb, a.id)).toBe(8);
    const { data, error } = await ordersApi
      .orders({ id: order.id })
      .status.patch({ status: "CANCELLED" });
    expect(error).toBeNull();
    expect(data).toMatchObject({ status: "CANCELLED" });
    expect(await stockOf(testDb, a.id)).toBe(10);
    expect(await inventory(box.id)).toEqual({ onHand: 5, reserved: 0 });
    await expectNoDrift(testDb);
  });

  test("keeps a pack variant while a pending order holds it", async () => {
    const { a, pack, variant } = await setup();
    const order = await placed([{ variantId: variant.id, quantity: 1 }]);
    const replace = () =>
      productsApi.products({ id: pack.id }).patch(
        {
          variants: {
            delete: [variant.id],
            create: [
              {
                prices: priced(900),
                names: named("solo box"),
                slots: [{ quantity: 1, options: [{ variantId: a.id }] }],
              },
            ],
          },
        },
        { headers: { "x-version": pack.version } },
      );
    const { error } = await replace();
    expect(error).toMatchObject({
      status: 409,
      value: { code: "VARIANT_RESERVED" },
    });

    const { error: cancelled } = await ordersApi
      .orders({ id: order.id })
      .status.patch({ status: "CANCELLED" });
    expect(cancelled).toBeNull();
    const { error: replaced } = await replace();
    expect(replaced).toBeNull();
    await expectNoDrift(testDb);
  });

  test("releases the stock of an expired pack checkout", async () => {
    const { b, box, variant } = await setup();
    const order = await placed([{ variantId: variant.id, quantity: 3 }]);
    expect(await stockOf(testDb, b.id)).toBe(5);
    expect(await send("checkout.session.expired", sessionOf(order))).toBe(200);
    expect(await stockOf(testDb, b.id)).toBe(8);
    expect(await inventory(box.id)).toEqual({ onHand: 5, reserved: 0 });
    await expectNoDrift(testDb);
  });

  test("takes the stock of a prepared pack order off the shelf", async () => {
    const { a, b, box, variant } = await setup();
    const order = await placed([{ variantId: variant.id, quantity: 1 }]);
    expect(await send("checkout.session.completed", sessionOf(order))).toBe(
      200,
    );
    const [parcel] = order.fulfillments;
    expectDefined(parcel);
    const { data, error } = await fulfillments({ id: parcel.id }).patch({
      status: "PREPARED",
    });
    expect(error).toBeNull();
    expect(data).toMatchObject({
      status: "PREPARED",
      order: { shipping: "PREPARED" },
    });
    expect(await inventory(a.inventoryId)).toEqual({ onHand: 8, reserved: 0 });
    expect(await inventory(b.inventoryId)).toEqual({ onHand: 7, reserved: 0 });
    expect(await inventory(box.id)).toEqual({ onHand: 4, reserved: 0 });
    await expectNoDrift(testDb);
  });

  test("spreads the discount of a pack line over its contents like its price", async () => {
    const { pack, variant } = await setup(1001);
    const { data: discount, error } = await discountsApi.discounts.post({
      translations: named("pack discount"),
      codes: { code: `T${randomLowerString(12).toUpperCase()}` },
      kind: "PERCENT",
      value: 10,
      appliesTo: "ITEMS",
      targets: [{ productId: pack.id }],
    });
    expect(error).toBeNull();
    expectDefined(discount);
    const [code] = discount.codes;
    expectDefined(code);
    const order = await placed(
      [{ variantId: variant.id, quantity: 2 }],
      code.code,
    );
    const [line] = order.items;
    expectDefined(line);
    expect(line.discountAmount).toBe(200);
    expect(
      line.children.map(({ allocatedAmount, discountAmount }) => [
        allocatedAmount,
        discountAmount,
      ]),
    ).toEqual([
      [1068, 107],
      [934, 93],
      [0, 0],
    ]);
    expect(order.discountAmount).toBe(200);
    await expectNoDrift(testDb);
  });

  test("never discounts a pack line by a stock it draws from", async () => {
    const { a, variant } = await setup();
    const { data: discount, error } = await discountsApi.discounts.post({
      translations: named("stock discount"),
      codes: { code: `T${randomLowerString(12).toUpperCase()}` },
      kind: "PERCENT",
      value: 10,
      appliesTo: "ITEMS",
      targets: [{ inventoryId: a.inventoryId }],
    });
    expect(error).toBeNull();
    expectDefined(discount);
    const [code] = discount.codes;
    expectDefined(code);
    const order = await placed(
      [
        { variantId: variant.id, quantity: 1 },
        { variantId: a.id, quantity: 1 },
      ],
      code.code,
    );
    expect(
      Object.fromEntries(
        order.items.map(({ variantId, discountAmount }) => [
          variantId,
          discountAmount,
        ]),
      ),
    ).toEqual({ [variant.id]: 0, [a.id]: 40 });
    await expectNoDrift(testDb);
  });
});
