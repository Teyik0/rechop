import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { stripeClient } from "@rechop/server/lib/stripe";
import { cartRouter } from "@rechop/server/modules/carts";
import { discountRouter } from "@rechop/server/modules/discounts";
import { fulfillmentRouter } from "@rechop/server/modules/fulfillments";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import { locationRouter } from "@rechop/server/modules/locations";
import { ordersRouter } from "@rechop/server/modules/orders";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import * as authPlugin from "@rechop/server/plugins/auth.plugin";

import { priced, spiceWorldStoreId, testDb } from "./setup";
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
  shippingAddress,
  shopOrigin,
  translated,
} from "./utils/helper";

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const api = treaty(inventoryRouter, { headers });
const productsApi = treaty(productsRouter, { headers });
const ordersApi = treaty(ordersRouter, { headers });
const { fulfillments } = treaty(fulfillmentRouter, { headers });
const discountsApi = treaty(discountRouter, { headers });
const cumin = `${import.meta.dir}/public/cumin.webp`;

const postPack = async (slots: ProductModel.bundleVariantCreate["slots"]) => {
  const { data, error } = await productsApi.products.post({
    kind: "BUNDLE",
    translations: translated(`pack ${randomLowerString(8)}`),
    status: "PUBLISHED",
    images: [{ position: 0, file: file(cumin) }],
    variants: [{ prices: priced(2000), names: named("gift box"), slots }],
  });
  expect(error).toBeNull();
  expectDefined(data);
  const [variant] = data.variants;
  expectDefined(variant);
  return { productId: data.id, variantId: variant.id };
};

const twoSpicesAndABox = async ({ a = 10, b = 10, box = 10 } = {}) => {
  const [spiceA, spiceB, boxes] = await Promise.all([
    createTestVariant(testDb, { price: 400, stock: a }),
    createTestVariant(testDb, { price: 700, stock: b }),
    createTestStock(testDb, {
      name: `box ${randomLowerString()}`,
      onHand: box,
    }),
  ]);
  const pack = await postPack([
    { quantity: 2, options: [{ variantId: spiceA.id }] },
    { quantity: 1, options: [{ variantId: spiceB.id }] },
    { quantity: 1, options: [{ inventoryId: boxes.id }] },
  ]);
  return { ...pack, spiceA, spiceB, boxes };
};

const packVariant = async (productId: string) => {
  const { data } = await productsApi
    .products({ id: productId })
    .get({ query: { locale: LOCALE } });
  expectDefined(data);
  const view = data;
  const variant = view.kind === "BUNDLE" ? view.variants[0] : undefined;
  expectDefined(variant);
  return { version: view.version, variant };
};

const inventory = async (id: string) => {
  const row = await testDb.db.query.inventory.findFirst({ where: { id } });
  expectDefined(row);
  return { onHand: row.onHand, reserved: row.reserved };
};

const soloBox = (variantId: string) => ({
  prices: priced(900),
  names: named("solo box"),
  slots: [{ quantity: 1, options: [{ variantId }] }],
});

describe.concurrent("Pack assembly", () => {
  it("reads what one pack takes from each stock and how many it can make", async () => {
    const box = await twoSpicesAndABox({ a: 9, b: 10, box: 3 });
    const { data: read, error } = await api.inventories
      .assembly({ variantId: box.variantId })
      .get();
    expect(error).toBeNull();
    expectDefined(read);
    expect(read).toMatchObject({
      variantId: box.variantId,
      productId: box.productId,
      readyStockId: null,
      ready: null,
      available: 3,
    });
    expect(
      Object.fromEntries(
        read.stocks.map(({ inventoryId, perPack }) => [inventoryId, perPack]),
      ),
    ).toEqual({
      [box.spiceA.inventoryId]: 2,
      [box.spiceB.inventoryId]: 1,
      [box.boxes.id]: 1,
    });
  });

  it("moves the components into a ready-made stock the pack owns", async () => {
    const box = await twoSpicesAndABox({ a: 10, b: 10, box: 10 });
    const { data: ready, error } = await api.inventories
      .assembly({ variantId: box.variantId })
      .post({ quantity: 4 });
    expect(error).toBeNull();
    expectDefined(ready);
    expect(ready).toMatchObject({
      productId: box.productId,
      dimension: "COUNT",
      quantity: 4,
      reserved: 0,
      lowStockAt: 1,
      selling: true,
      usedBy: { products: 1, variants: 1 },
    });
    expect(await inventory(box.spiceA.inventoryId)).toEqual({
      onHand: 2,
      reserved: 0,
    });
    expect(await inventory(box.spiceB.inventoryId)).toEqual({
      onHand: 6,
      reserved: 0,
    });
    expect(await inventory(box.boxes.id)).toEqual({ onHand: 6, reserved: 0 });
    const { variant } = await packVariant(box.productId);
    expect(variant).toMatchObject({ ready: 4, available: 5 });

    const { data: more } = await api.inventories
      .assembly({ variantId: box.variantId })
      .post({ quantity: 1 });
    expect(more).toMatchObject({ id: ready.id, quantity: 5 });
    const { data: after } = await api.inventories
      .assembly({ variantId: box.variantId })
      .get();
    expect(after).toMatchObject({
      readyStockId: ready.id,
      ready: 5,
      available: 0,
    });
    await expectNoDrift(testDb);
  });

  it("keeps a pack on sale from its ready-made stock once a component runs out, and low", async () => {
    const box = await twoSpicesAndABox({ a: 10, b: 10, box: 1 });
    const { error } = await api.inventories
      .assembly({ variantId: box.variantId })
      .post({ quantity: 1 });
    expect(error).toBeNull();
    const { variant } = await packVariant(box.productId);
    expect(variant).toMatchObject({
      ready: 1,
      available: 1,
      stockState: "low",
    });
    const { data: listed } = await productsApi.products.get({
      query: { locale: LOCALE, kind: "BUNDLE", stock: "out", take: 100 },
    });
    expect(listed?.map(({ id }) => id)).not.toContain(box.productId);
    await expectNoDrift(testDb);
  });

  it("refuses more than the stocks can make, naming the short ones, and moves nothing", async () => {
    const box = await twoSpicesAndABox({ a: 10, b: 10, box: 2 });
    const { error } = await api.inventories
      .assembly({ variantId: box.variantId })
      .post({ quantity: 3 });
    expect(error?.status).toBe(409);
    expect(error?.value).toMatchObject({
      code: "ASSEMBLY_SHORT",
      ids: [box.boxes.id],
      available: 2,
    });
    const { data: read } = await api.inventories
      .assembly({ variantId: box.variantId })
      .get();
    expect(read).toMatchObject({ readyStockId: null, available: 2 });
  });

  it("takes ready-made packs apart, putting the items back, but not the ones orders hold", async () => {
    const box = await twoSpicesAndABox({ a: 10, b: 10, box: 10 });
    const { data: ready } = await api.inventories
      .assembly({ variantId: box.variantId })
      .post({ quantity: 4 });
    expectDefined(ready);
    const { data: apart, error } = await api.inventories
      .disassembly({ variantId: box.variantId })
      .post({ quantity: 3 });
    expect(error).toBeNull();
    expect(apart).toMatchObject({ id: ready.id, quantity: 1 });
    expect(await inventory(box.spiceA.inventoryId)).toEqual({
      onHand: 8,
      reserved: 0,
    });
    expect(await inventory(box.boxes.id)).toEqual({ onHand: 9, reserved: 0 });

    const { error: short } = await api.inventories
      .disassembly({ variantId: box.variantId })
      .post({ quantity: 2 });
    expect(short?.status).toBe(409);
    expect(short?.value).toMatchObject({ code: "READY_SHORT", available: 1 });
    expect(await inventory(ready.id)).toEqual({ onHand: 1, reserved: 0 });
    await expectNoDrift(testDb);
  });

  it("refuses to take apart a pack never assembled", async () => {
    const box = await twoSpicesAndABox();
    const { error } = await api.inventories
      .disassembly({ variantId: box.variantId })
      .post({ quantity: 1 });
    expect(error?.status).toBe(409);
    expect(error?.value).toMatchObject({ code: "READY_SHORT", available: 0 });
  });

  it("refuses to change what a variant holds while ready-made packs are left, then drops its empty ready-made stock", async () => {
    const box = await twoSpicesAndABox();
    const { data: ready } = await api.inventories
      .assembly({ variantId: box.variantId })
      .post({ quantity: 2 });
    expectDefined(ready);
    const { version, variant } = await packVariant(box.productId);
    const [slot] = "slots" in variant ? variant.slots : [];
    expectDefined(slot);
    const patch = (
      variants: ProductModel.bundleVariantOperations,
      at: number,
    ) =>
      productsApi
        .products({ id: box.productId })
        .patch({ variants }, { headers: { "x-version": at } });
    const resize = {
      update: [
        {
          id: box.variantId,
          slots: { update: [{ id: slot.id, quantity: 3 }] },
        },
      ],
    };

    const [resized, deleted] = await Promise.all([
      patch(resize, version),
      patch(
        { delete: [box.variantId], create: [soloBox(box.spiceA.id)] },
        version,
      ),
    ]);
    for (const refused of [resized, deleted]) {
      expect(refused.error).toMatchObject({
        status: 409,
        value: { code: "PACK_READY_LEFT" },
      });
    }

    const { error: repriced } = await patch(
      {
        update: [
          {
            id: box.variantId,
            prices: { update: priced(2100) },
            slots: { update: [{ id: slot.id, quantity: slot.quantity }] },
          },
        ],
      },
      version,
    );
    expect(repriced).toBeNull();

    const { error: apart } = await api.inventories
      .disassembly({ variantId: box.variantId })
      .post({ quantity: 2 });
    expect(apart).toBeNull();
    const { error: changed } = await patch(resize, version + 1);
    expect(changed).toBeNull();
    expect(
      await testDb.db.query.inventory.findFirst({ where: { id: ready.id } }),
    ).toBeUndefined();
    const { data: read } = await api.inventories
      .assembly({ variantId: box.variantId })
      .get();
    expect(read).toMatchObject({ readyStockId: null, ready: null });
    await expectNoDrift(testDb);
  });

  it("drops the empty ready-made stock of a deleted variant", async () => {
    const box = await twoSpicesAndABox();
    const { data: ready } = await api.inventories
      .assembly({ variantId: box.variantId })
      .post({ quantity: 1 });
    expectDefined(ready);
    const { error: apart } = await api.inventories
      .disassembly({ variantId: box.variantId })
      .post({ quantity: 1 });
    expect(apart).toBeNull();
    const { version } = await packVariant(box.productId);
    const { error } = await productsApi.products({ id: box.productId }).patch(
      {
        variants: {
          delete: [box.variantId],
          create: [soloBox(box.spiceA.id)],
        },
      },
      { headers: { "x-version": version } },
    );
    expect(error).toBeNull();
    expect(
      await testDb.db.query.inventory.findFirst({ where: { id: ready.id } }),
    ).toBeUndefined();
    await expectNoDrift(testDb);
  });

  it("keeps a pack with ready-made packs left from being deleted", async () => {
    const box = await twoSpicesAndABox();
    const { error: assembled } = await api.inventories
      .assembly({ variantId: box.variantId })
      .post({ quantity: 1 });
    expect(assembled).toBeNull();
    const remove = () => productsApi.products({ id: box.productId }).delete();
    const { error } = await remove();
    expect(error).toMatchObject({
      status: 409,
      value: { code: "PACK_READY_LEFT" },
    });
    const { error: apart } = await api.inventories
      .disassembly({ variantId: box.variantId })
      .post({ quantity: 1 });
    expect(apart).toBeNull();
    const { error: removed } = await remove();
    expect(removed).toBeNull();
    await expectNoDrift(testDb);
  });

  it("keeps a ready-made stock out of other slots and variants", async () => {
    const box = await twoSpicesAndABox();
    const { data: ready } = await api.inventories
      .assembly({ variantId: box.variantId })
      .post({ quantity: 1 });
    expectDefined(ready);
    const { data: found } = await productsApi.products.components.get({
      query: { q: ready.name },
    });
    expect(found?.stocks.map(({ inventoryId }) => inventoryId)).not.toContain(
      ready.id,
    );
    const { error } = await productsApi.products.post({
      kind: "BUNDLE",
      translations: translated(`pack ${randomLowerString(8)}`),
      status: "DRAFT",
      images: [{ position: 0, file: file(cumin) }],
      variants: [
        {
          prices: priced(3000),
          names: named("double box"),
          slots: [{ quantity: 2, options: [{ inventoryId: ready.id }] }],
        },
      ],
    });
    expect(error).toMatchObject({
      status: 422,
      value: { code: "READY_STOCK_LINKED", ids: [ready.id] },
    });
  });

  it("leaves an empty ready-made stock out of what to restock", async () => {
    const box = await twoSpicesAndABox();
    const { data: ready } = await api.inventories
      .assembly({ variantId: box.variantId })
      .post({ quantity: 1 });
    expectDefined(ready);
    const { error: apart } = await api.inventories
      .disassembly({ variantId: box.variantId })
      .post({ quantity: 1 });
    expect(apart).toBeNull();
    const { data: facets } = await api.inventories.facets.get({
      query: { name: ready.name },
    });
    expect(facets).toMatchObject({
      state: { all: 1, out: 1 },
      restock: { out: 0, low: 0 },
    });
  });

  it("names a ready-made stock within the stock name limit", async () => {
    const spice = await createTestVariant(testDb, { price: 400, stock: 5 });
    const long = "z".repeat(100);
    const { data, error } = await productsApi.products.post({
      kind: "BUNDLE",
      translations: translated(`pack ${randomLowerString(8)}`),
      status: "DRAFT",
      images: [{ position: 0, file: file(cumin) }],
      variants: [
        {
          prices: priced(900),
          names: named(long),
          slots: [{ quantity: 1, options: [{ variantId: spice.id }] }],
        },
      ],
    });
    expect(error).toBeNull();
    const variantId = data?.variants[0]?.id;
    expectDefined(variantId);
    const { data: ready } = await api.inventories
      .assembly({ variantId })
      .post({ quantity: 1 });
    expectDefined(ready);
    expect(ready.name.length).toBeLessThanOrEqual(100);
    expect(ready.name).toContain("ready-made");
  });

  it("answers 404 for a variant that is not a pack's", async () => {
    const single = await createTestVariant(testDb);
    const { error } = await api.inventories
      .assembly({ variantId: single.id })
      .get();
    expect(error?.status).toBe(404);
    expect(error?.value).toMatchObject({ code: "PACK_VARIANT_NOT_FOUND" });
  });

  it("refuses a pack that lets the customer choose", async () => {
    const [first, second] = await Promise.all([
      createTestVariant(testDb, { price: 400 }),
      createTestVariant(testDb, { price: 500 }),
    ]);
    const pack = await postPack([
      {
        quantity: 1,
        options: [{ variantId: first.id }, { variantId: second.id }],
      },
    ]);
    const { error } = await api.inventories
      .assembly({ variantId: pack.variantId })
      .post({ quantity: 1 });
    expect(error?.status).toBe(409);
    expect(error?.value).toMatchObject({ code: "PACK_NOT_ASSEMBLABLE" });
  });
});

describe.concurrent("Checkout of ready-made packs", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  const checkout = async (variantId: string, quantity: number) => {
    const shopper = await createShopper(testDb);
    return await shopper.orders.checkout.post({
      items: [{ variantId, quantity }],
      shippingAddress,
      locale: LOCALE,
    });
  };

  const shopperCart = async () =>
    treaty(cartRouter, {
      headers: {
        cookie: await createSessionCookie(testDb, "customer"),
        [PUBLIC_ORIGIN_HEADER]: shopOrigin,
      },
    });

  const pay = async (order: {
    id: string;
    stripeSessionId: string;
    totalAmount: number;
  }) => {
    const payload = JSON.stringify({
      id: `evt_${crypto.randomUUID()}`,
      object: "event",
      type: "checkout.session.completed",
      data: {
        object: {
          mode: "payment",
          id: order.stripeSessionId,
          metadata: { orderId: order.id },
          payment_status: "paid",
          payment_intent: `pi_${order.id}`,
          amount_total: order.totalAmount,
        },
      },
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

  it("takes ready-made packs first, then assembles the rest, on one order line", async () => {
    const box = await twoSpicesAndABox({ a: 10, b: 10, box: 10 });
    const { data: ready } = await api.inventories
      .assembly({ variantId: box.variantId })
      .post({ quantity: 2 });
    expectDefined(ready);
    const { data, error } = await checkout(box.variantId, 3);
    expect(error).toBeNull();
    expectDefined(data);
    const { order } = data;

    expect(order.items).toMatchObject([
      { variantId: box.variantId, quantity: 3, totalPrice: 6000 },
    ]);
    expect(order.items[0]?.children).toMatchObject([
      { variantId: box.spiceA.id, quantity: 6 },
      { variantId: box.spiceB.id, quantity: 3 },
      { variantId: null, quantity: 3 },
    ]);
    expect(await inventory(ready.id)).toEqual({ onHand: 2, reserved: 2 });
    expect(await inventory(box.spiceA.inventoryId)).toEqual({
      onHand: 6,
      reserved: 2,
    });
    expect(await inventory(box.boxes.id)).toEqual({ onHand: 8, reserved: 1 });
    await expectNoDrift(testDb);

    const { error: cancelled } = await ordersApi
      .orders({ id: order.id })
      .status.patch({ status: "CANCELLED" });
    expect(cancelled).toBeNull();
    expect(await inventory(ready.id)).toEqual({ onHand: 2, reserved: 0 });
    expect(await inventory(box.spiceA.inventoryId)).toEqual({
      onHand: 6,
      reserved: 0,
    });
    await expectNoDrift(testDb);
  });

  it("empties the cart of a paid line taken partly from ready-made packs, then ships it", async () => {
    const box = await twoSpicesAndABox({ a: 20, b: 20, box: 20 });
    const { data: ready } = await api.inventories
      .assembly({ variantId: box.variantId })
      .post({ quantity: 2 });
    expectDefined(ready);
    const cart = await shopperCart();
    const { error: added } = await cart
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { add: [{ variantId: box.variantId, quantity: 5 }] } },
        { query: { locale: LOCALE } },
      );
    expect(added).toBeNull();
    const { data, error } = await cart.account.cart.checkout.post({
      shippingAddress,
      locale: LOCALE,
    });
    expect(error).toBeNull();
    expectDefined(data);
    const { order } = data;
    expect(order.items.map(({ quantity }) => quantity)).toEqual([5]);

    expect(await pay(order)).toBe(200);
    const { data: after } = await cart
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({
        query: { locale: LOCALE },
      });
    expect(after?.lines).toEqual([]);

    const [parcel] = order.fulfillments;
    expectDefined(parcel);
    const { error: prepared } = await fulfillments({ id: parcel.id }).patch({
      status: "PREPARED",
    });
    expect(prepared).toBeNull();
    expect(await inventory(ready.id)).toEqual({ onHand: 0, reserved: 0 });
    expect(await inventory(box.spiceA.inventoryId)).toEqual({
      onHand: 10,
      reserved: 0,
    });
    expect(await inventory(box.boxes.id)).toEqual({ onHand: 15, reserved: 0 });
    await expectNoDrift(testDb);
  });

  it("gives a pack partly from ready-made packs", async () => {
    const [spice, box] = await Promise.all([
      createTestVariant(testDb, { price: 1000, stock: 10 }),
      twoSpicesAndABox({ a: 10, b: 10, box: 10 }),
    ]);
    const { data: ready } = await api.inventories
      .assembly({ variantId: box.variantId })
      .post({ quantity: 1 });
    expectDefined(ready);
    const { data: promo, error: promoted } = await discountsApi.discounts.post({
      translations: named(`promo ${randomLowerString(6)}`),
      automatic: true,
      type: "BUY_GET",
      kind: "PERCENT",
      value: 100,
      appliesTo: "ITEMS",
      getQuantity: 2,
      gift: true,
      targets: [
        { variantId: spice.id, role: "BUY" },
        { variantId: box.variantId, role: "GET" },
      ],
    });
    expect(promoted).toBeNull();
    expectDefined(promo);
    const cart = await shopperCart();
    const { error: added } = await cart
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { add: [{ variantId: spice.id, quantity: 1 }] } },
        { query: { locale: LOCALE } },
      );
    expect(added).toBeNull();
    const { data, error } = await cart.account.cart.checkout.post({
      shippingAddress,
      locale: LOCALE,
    });
    expect(error).toBeNull();
    expect(data?.order.items).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          variantId: box.variantId,
          giftOf: promo.id,
          quantity: 2,
          discountAmount: 4000,
        }),
      ]),
    );
    expect(await inventory(ready.id)).toEqual({ onHand: 1, reserved: 1 });
    expect(await inventory(box.boxes.id)).toEqual({ onHand: 9, reserved: 1 });
    await expectNoDrift(testDb);
  });

  it("sells ready-made packs once a component is out, and no more", async () => {
    const box = await twoSpicesAndABox({ a: 10, b: 10, box: 2 });
    const { data: ready } = await api.inventories
      .assembly({ variantId: box.variantId })
      .post({ quantity: 2 });
    expectDefined(ready);
    const { data, error } = await checkout(box.variantId, 2);
    expect(error).toBeNull();
    expect(data?.order.items).toMatchObject([
      { variantId: box.variantId, quantity: 2 },
    ]);
    expect(await inventory(ready.id)).toEqual({ onHand: 2, reserved: 2 });
    expect(await inventory(box.boxes.id)).toEqual({ onHand: 0, reserved: 0 });

    const { error: short } = await checkout(box.variantId, 1);
    expect(short?.status).toBe(409);
    await expectNoDrift(testDb);
  });

  it("places an order while the first assembly of its pack commits", async () => {
    const box = await twoSpicesAndABox({ a: 20, b: 20, box: 20 });
    const [assembled, placed] = await Promise.all([
      api.inventories
        .assembly({ variantId: box.variantId })
        .post({ quantity: 3 }),
      checkout(box.variantId, 2),
    ]);
    expect(assembled.error).toBeNull();
    expect(placed.error).toBeNull();
    await expectNoDrift(testDb);
  });

  it("assembles a pack at one location, from the stock that location holds", async () => {
    const box = await twoSpicesAndABox({ a: 10, b: 10, box: 10 });
    const { data: place } = await treaty(locationRouter, {
      headers,
    }).locations.post({ name: `atelier ${randomLowerString()}` });
    expectDefined(place);
    const at = { locationId: place.id };
    const pack = api.inventories.assembly({ variantId: box.variantId });
    const { data: main } = await pack.get();
    expectDefined(main);
    expect(main.locationId).not.toBe(place.id);

    expect((await pack.get({ query: at })).data).toMatchObject({
      locationId: place.id,
      available: 0,
    });
    const { error: short } = await pack.post({ quantity: 1, ...at });
    expect(short).toMatchObject({
      status: 409,
      value: { code: "ASSEMBLY_SHORT" },
    });

    const moved = await Promise.all(
      [
        [box.spiceA.inventoryId, 4],
        [box.spiceB.inventoryId, 2],
        [box.boxes.id, 3],
      ].map(([id, quantity]) =>
        api.inventories({ id: String(id) }).transfers.post({
          from: main.locationId,
          to: place.id,
          quantity: Number(quantity),
        }),
      ),
    );
    expect(moved.map((sent) => sent.error)).toEqual([null, null, null]);
    expect((await pack.get({ query: at })).data?.available).toBe(2);
    expect((await pack.get()).data?.available).toBe(3);

    const { data: ready, error } = await pack.post({ quantity: 2, ...at });
    expect(error).toBeNull();
    expectDefined(ready);
    expect(ready.quantity).toBe(2);
    const levels = async (id: string) =>
      Object.fromEntries(
        ((await api.inventories({ id }).levels.get()).data ?? []).map(
          ({ locationId, onHand }) => [locationId, onHand],
        ),
      );
    expect(await levels(ready.id)).toMatchObject({
      [place.id]: 2,
      [main.locationId]: 0,
    });
    expect(await levels(box.spiceA.inventoryId)).toMatchObject({
      [place.id]: 0,
      [main.locationId]: 6,
    });
    expect(await levels(box.boxes.id)).toMatchObject({
      [place.id]: 1,
      [main.locationId]: 7,
    });
    expect((await pack.get({ query: at })).data).toMatchObject({
      ready: 2,
      available: 0,
    });
    expect((await pack.get()).data).toMatchObject({ ready: 0, available: 3 });

    const apart = api.inventories.disassembly({ variantId: box.variantId });
    expect((await apart.post({ quantity: 1 })).error).toMatchObject({
      status: 409,
      value: { code: "READY_SHORT", available: 0 },
    });
    expect((await apart.post({ quantity: 1, ...at })).error).toBeNull();
    expect(await levels(box.spiceA.inventoryId)).toMatchObject({
      [place.id]: 2,
    });
    await expectNoDrift(testDb);
  });
});
