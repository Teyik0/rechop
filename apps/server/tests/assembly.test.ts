import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@spice-world/server/client";
import { stripeClient } from "@spice-world/server/lib/stripe";
import { cartRouter } from "@spice-world/server/modules/carts";
import { inventoryRouter } from "@spice-world/server/modules/inventories";
import { ordersRouter } from "@spice-world/server/modules/orders";
import { productsRouter } from "@spice-world/server/modules/products";
import type * as ProductModel from "@spice-world/server/modules/products/model";
import { adminView } from "@spice-world/server/modules/products/model";
import * as authPlugin from "@spice-world/server/plugins/auth.plugin";

import { testDb } from "./setup";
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
  stockOf,
  translated,
} from "./utils/helper";

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const api = treaty(inventoryRouter, { headers });
const productsApi = treaty(productsRouter, { headers });
const ordersApi = treaty(ordersRouter, { headers });
const cumin = `${import.meta.dir}/public/cumin.webp`;

const postPack = async (slots: ProductModel.bundleVariantCreate["slots"]) => {
  const { data, error } = await productsApi.products.post({
    kind: "BUNDLE",
    translations: translated(`pack ${randomLowerString(8)}`),
    status: "PUBLISHED",
    images: [{ position: 0, file: file(cumin) }],
    variants: [{ price: 2000, names: named("gift box"), slots }],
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

const recipe = async (variantId: string) => {
  const { data, error } = await api.inventories.assembly({ variantId }).get();
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const quantities = async (variantId: string) =>
  Object.fromEntries(
    (await recipe(variantId)).stocks.map(({ inventoryId, quantity }) => [
      inventoryId,
      quantity,
    ]),
  );

const assemble = async (variantId: string, quantity: number) => {
  const { data, error } = await api.inventories
    .assembly({ variantId })
    .post({ quantity });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const packVariant = async (productId: string) => {
  const { data } = await productsApi
    .products({ id: productId })
    .get({ query: { locale: LOCALE } });
  expectDefined(data);
  const view = adminView(data);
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
  price: 900,
  names: named("solo box"),
  slots: [{ quantity: 1, options: [{ variantId }] }],
});

describe.concurrent("Pack assembly", () => {
  it("reads what one pack takes from each stock and how many it can make", async () => {
    const box = await twoSpicesAndABox({ a: 9, b: 10, box: 3 });
    const read = await recipe(box.variantId);
    expect(read).toMatchObject({
      variantId: box.variantId,
      productId: box.productId,
      readyStockId: null,
      ready: null,
      available: 3,
    });
    const linkOf = async (variantId: string) => {
      const link = await testDb.db.query.variantInventory.findFirst({
        where: { variantId },
      });
      expectDefined(link);
      return link.inventoryId;
    };
    expect(
      Object.fromEntries(
        read.stocks.map(({ inventoryId, perPack }) => [inventoryId, perPack]),
      ),
    ).toEqual({
      [await linkOf(box.spiceA.id)]: 2,
      [await linkOf(box.spiceB.id)]: 1,
      [box.boxes.id]: 1,
    });
  });

  it("moves the components into a ready-made stock the pack owns", async () => {
    const box = await twoSpicesAndABox({ a: 10, b: 10, box: 10 });
    const before = await quantities(box.variantId);
    const ready = await assemble(box.variantId, 4);
    expect(ready).toMatchObject({
      productId: box.productId,
      dimension: "COUNT",
      quantity: 4,
      reserved: 0,
      selling: true,
      usedBy: { products: 1, variants: 1 },
    });

    const after = await recipe(box.variantId);
    expect(after).toMatchObject({
      readyStockId: ready.id,
      ready: 4,
      available: 1,
    });
    for (const { inventoryId, perPack, quantity } of after.stocks) {
      expect(quantity).toBe((before[inventoryId] ?? 0) - 4 * perPack);
    }
    const { variant } = await packVariant(box.productId);
    expect(variant).toMatchObject({ ready: 4, available: 5 });

    expect(await assemble(box.variantId, 1)).toMatchObject({
      id: ready.id,
      quantity: 5,
    });
    expect(await recipe(box.variantId)).toMatchObject({
      ready: 5,
      available: 0,
    });
    await expectNoDrift(testDb);
  });

  it("keeps a pack on sale from its ready-made stock once a component runs out", async () => {
    const box = await twoSpicesAndABox({ a: 10, b: 10, box: 1 });
    await assemble(box.variantId, 1);
    const { variant } = await packVariant(box.productId);
    expect(variant).toMatchObject({ ready: 1, available: 1 });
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
    expect(await recipe(box.variantId)).toMatchObject({
      readyStockId: null,
      available: 2,
    });
  });

  it("refuses to change what a variant holds, or to delete it, while ready-made packs are left", async () => {
    const box = await twoSpicesAndABox();
    const ready = await assemble(box.variantId, 2);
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

    const [resized, deleted] = await Promise.all([
      patch(
        {
          update: [
            {
              id: box.variantId,
              slots: { update: [{ id: slot.id, quantity: 3 }] },
            },
          ],
        },
        version,
      ),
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
            price: 2100,
            slots: { update: [{ id: slot.id, quantity: slot.quantity }] },
          },
        ],
      },
      version,
    );
    expect(repriced).toBeNull();
    expect(await recipe(box.variantId)).toMatchObject({ ready: 2 });

    const { error: emptied } = await api
      .inventories({ id: ready.id })
      .patch({ adjust: -2 });
    expect(emptied).toBeNull();
    const { error: replaced } = await patch(
      { delete: [box.variantId], create: [soloBox(box.spiceA.id)] },
      version + 1,
    );
    expect(replaced).toBeNull();
    expect(
      await testDb.db.query.inventory.findFirst({ where: { id: ready.id } }),
    ).toBeUndefined();
    await expectNoDrift(testDb);
  });

  it("keeps a pack with ready-made packs left from being deleted", async () => {
    const box = await twoSpicesAndABox();
    const ready = await assemble(box.variantId, 1);
    const remove = () => productsApi.products({ id: box.productId }).delete();
    const { error } = await remove();
    expect(error).toMatchObject({
      status: 409,
      value: { code: "PACK_READY_LEFT" },
    });
    const { error: emptied } = await api
      .inventories({ id: ready.id })
      .patch({ adjust: -1 });
    expect(emptied).toBeNull();
    const { error: removed } = await remove();
    expect(removed).toBeNull();
    await expectNoDrift(testDb);
  });

  it("keeps a ready-made stock out of other slots and variants", async () => {
    const box = await twoSpicesAndABox();
    const ready = await assemble(box.variantId, 1);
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
          price: 3000,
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
          price: 900,
          names: named(long),
          slots: [{ quantity: 1, options: [{ variantId: spice.id }] }],
        },
      ],
    });
    expect(error).toBeNull();
    const variantId = data?.variants[0]?.id;
    expectDefined(variantId);
    const ready = await assemble(variantId, 1);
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

  it("takes ready-made packs first, then assembles the rest from the components", async () => {
    const box = await twoSpicesAndABox({ a: 10, b: 10, box: 10 });
    const ready = await assemble(box.variantId, 2);
    const { data, error } = await checkout(box.variantId, 3);
    expect(error).toBeNull();
    expectDefined(data);
    const { order } = data;

    expect(order.items).toMatchObject([
      { variantId: box.variantId, quantity: 2, totalPrice: 4000 },
      { variantId: box.variantId, quantity: 1, totalPrice: 2000 },
    ]);
    expect(order.subtotalAmount).toBe(6000);
    expect(await inventory(ready.id)).toEqual({ onHand: 2, reserved: 2 });
    expect(await stockOf(testDb, box.spiceA.id)).toBe(10 - 4 - 2);
    expect(await inventory(box.boxes.id)).toEqual({ onHand: 8, reserved: 1 });
    await expectNoDrift(testDb);

    const { error: cancelled } = await ordersApi
      .orders({ id: order.id })
      .status.patch({ status: "CANCELLED" });
    expect(cancelled).toBeNull();
    expect(await inventory(ready.id)).toEqual({ onHand: 2, reserved: 0 });
    expect(await stockOf(testDb, box.spiceA.id)).toBe(6);
    await expectNoDrift(testDb);
  });

  it("empties the cart of a paid line taken partly from ready-made packs", async () => {
    const box = await twoSpicesAndABox({ a: 20, b: 20, box: 20 });
    await assemble(box.variantId, 2);
    const cart = treaty(cartRouter, {
      headers: {
        cookie: await createSessionCookie(testDb, "user"),
        [PUBLIC_ORIGIN_HEADER]: shopOrigin,
      },
    });
    const { error: added } = await cart.account.cart.patch(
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
    expect(order.items.map(({ quantity }) => quantity)).toEqual([2, 3]);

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
    expect(response.status).toBe(200);
    const { data: after } = await cart.account.cart.get({
      query: { locale: LOCALE },
    });
    expect(after?.lines).toEqual([]);
    await expectNoDrift(testDb);
  });

  it("sells ready-made packs once a component is out, and no more", async () => {
    const box = await twoSpicesAndABox({ a: 10, b: 10, box: 2 });
    const ready = await assemble(box.variantId, 2);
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
});
