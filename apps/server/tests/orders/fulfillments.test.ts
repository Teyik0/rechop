import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import { localeRouter } from "@rechop/server/modules/locales";
import {
  locationRouter,
  stockPoolRouter,
} from "@rechop/server/modules/locations";
import { ordersRouter } from "@rechop/server/modules/orders";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";

import { inventoryTable } from "../../drizzle/schema";
import { priced, spiceWorldStoreId, testDb } from "../setup";
import { lastEmailTo, sentEmails } from "../utils/auth-services";
import {
  createLinkedVariant,
  createSession,
  createSessionCookie,
  createShopper,
  createTestOrder,
  createTestUser,
  createTestVariant,
  expectDefined,
  expectNoDrift,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  payOrder,
  race,
  randomLowerString,
  shippingAddress,
  translated,
} from "../utils/helper";
import { serveDomains } from "../utils/stores";

await mockUtapi();
const member = { headers: { cookie: await createSessionCookie(testDb) } };
const { inventories } = treaty(inventoryRouter, member);
const { locations } = treaty(locationRouter, member);
const { locales } = treaty(localeRouter, member);
const { orders } = treaty(ordersRouter, member);
const pools = treaty(stockPoolRouter, member)["stock-pools"];
const { products } = treaty(productsRouter, member);
const { stores } = treaty(storeRouter, member);

let stripe: Awaited<ReturnType<typeof mockStripe>>;

beforeAll(async () => {
  stripe = await mockStripe();
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
});

const { data: startLocations } = await locations.get();
const [main] = startLocations ?? [];
expectDefined(main);

const openShop = async () => {
  const [near, far] = await Promise.all(
    ["Proche", "Loin"].map(async (name) => {
      const { data } = await locations.post({
        name: `${name} ${randomLowerString(10)}`,
      });
      expectDefined(data);
      return data;
    }),
  );
  expectDefined(near);
  expectDefined(far);
  const { data: pool } = await pools.post({
    name: `Groupe ${randomLowerString(10)}`,
    locations: [near.id, far.id],
  });
  expectDefined(pool);
  const handle = `shop-${randomLowerString(10)}`;
  const { data: store } = await stores.post({
    name: `Shop ${handle}`,
    handle,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency: "EUR",
    prices: { shareWith: spiceWorldStoreId },
    stockPoolId: pool.id,
  });
  expectDefined(store);
  await serveDomains(testDb, store.id, { add: [`${handle}.example.com`] });
  const shopper = await createShopper(testDb);
  const customer = shopper.shopAt(originOf(`${handle}.example.com`));
  const place = async (
    items: { quantity: number; variantId: string }[],
    paid = true,
  ) => {
    const { data, error } = await customer.orders.checkout.post({
      items,
      shippingAddress,
      locale: LOCALE,
    });
    expect(error).toBeNull();
    expectDefined(data);
    if (paid) {
      await payOrder(data.order);
    }
    const { data: order } = await orders({ id: data.order.id }).get();
    expectDefined(order);
    return order;
  };
  const stockAt = async (
    quantities: { far?: number; near?: number },
    price = 500,
  ) => {
    const variant = await createTestVariant(testDb, { price, stock: 10 });
    for (const [to, quantity] of [
      [near.id, quantities.near],
      [far.id, quantities.far],
    ] as const) {
      if (quantity) {
        // biome-ignore lint/performance/noAwaitInLoops: two transfers of one stock wait for each other
        const { error } = await inventories({
          id: variant.inventoryId,
        }).transfers.post({ from: main.id, to, quantity });
        expect(error).toBeNull();
      }
    }
    return variant;
  };
  return { customer, far, near, place, stockAt, store };
};

const levelsOf = async (inventoryId: string) => {
  const { data } = await inventories({ id: inventoryId }).levels.get();
  return Object.fromEntries(
    (data ?? []).map(({ locationId, onHand, reserved }) => [
      locationId,
      { onHand, reserved },
    ]),
  );
};

type Order = Awaited<ReturnType<Awaited<ReturnType<typeof openShop>>["place"]>>;

const parcelAt = (order: Order | null, location: { id: string }) => {
  const parcel = order?.fulfillments.find(
    (one) => one.location?.id === location.id,
  );
  expectDefined(parcel);
  return parcel;
};

const advance = (
  { id }: { id: string },
  fulfillmentId: string,
  body: OrderModel.fulfillmentStep,
) => orders({ id }).fulfillments({ fulfillmentId }).patch(body);

const SHIPPED = { status: "SHIPPED", trackingNumber: "6A123" } as const;

const splitOrder = async () => {
  const shop = await openShop();
  const [pepper, salt] = await Promise.all([
    shop.stockAt({ near: 3 }),
    shop.stockAt({ far: 3 }),
  ]);
  const order = await shop.place([
    { variantId: pepper.id, quantity: 2 },
    { variantId: salt.id, quantity: 1 },
  ]);
  return {
    ...shop,
    order,
    pepper,
    salt,
    nearParcel: parcelAt(order, shop.near),
    farParcel: parcelAt(order, shop.far),
  };
};

describe.concurrent("Parcels of an order", () => {
  test("an order served by one location is one parcel, prepared then shipped then delivered", async () => {
    const shop = await openShop();
    const pepper = await shop.stockAt({ near: 5 });
    const order = await shop.place([{ variantId: pepper.id, quantity: 2 }]);
    const [line] = order.items;
    const [parcel, ...others] = order.fulfillments;
    expectDefined(line);
    expectDefined(parcel);
    expect(others).toEqual([]);
    expect(order).toMatchObject({ status: "PAID", shipping: "PENDING" });
    expect(parcel).toMatchObject({
      location: { id: shop.near.id, name: shop.near.name },
      status: "PENDING",
      items: [
        {
          orderItemId: line.id,
          productName: line.productName,
          variantSku: pepper.sku,
          quantity: 2,
        },
      ],
    });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 5, reserved: 2 },
    });

    const prepared = await advance(order, parcel.id, { status: "PREPARED" });
    expect(prepared.data).toEqual({
      ...order,
      shipping: "PREPARED",
      fulfillments: [
        {
          ...parcel,
          status: "PREPARED",
          preparedAt: expect.any(Date),
          updatedAt: expect.any(Date),
        },
      ],
    });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 3, reserved: 0 },
    });

    const shipped = await advance(order, parcel.id, SHIPPED);
    expect(shipped.data).toMatchObject({
      shipping: "SHIPPED",
      fulfillments: [
        {
          status: "SHIPPED",
          trackingNumber: "6A123",
          preparedAt: prepared.data?.fulfillments[0]?.preparedAt,
          shippedAt: expect.any(Date),
          deliveredAt: null,
        },
      ],
    });
    const delivered = await advance(order, parcel.id, { status: "DELIVERED" });
    expect(delivered.data).toMatchObject({
      shipping: "DELIVERED",
      fulfillments: [
        {
          status: "DELIVERED",
          trackingNumber: "6A123",
          shippedAt: shipped.data?.fulfillments[0]?.shippedAt,
          deliveredAt: expect.any(Date),
        },
      ],
    });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 3, reserved: 0 },
    });
  });

  test("an order served by two locations is two parcels, each at its own pace, and shows the least advanced", async () => {
    const { customer, far, near, order, pepper, salt, nearParcel, farParcel } =
      await splitOrder();
    expect(order.fulfillments).toHaveLength(2);
    expect(nearParcel.items).toMatchObject([{ quantity: 2 }]);
    expect(farParcel.items).toMatchObject([{ quantity: 1 }]);

    expect(
      (await advance(order, nearParcel.id, { status: "PREPARED" })).data,
    ).toMatchObject({ shipping: "PENDING" });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [near.id]: { onHand: 1, reserved: 0 },
    });
    expect(await levelsOf(salt.inventoryId)).toMatchObject({
      [far.id]: { onHand: 3, reserved: 1 },
    });
    expect((await advance(order, nearParcel.id, SHIPPED)).data).toMatchObject({
      shipping: "PENDING",
    });
    expect(
      (await advance(order, farParcel.id, { status: "PREPARED" })).data,
    ).toMatchObject({ shipping: "PREPARED" });
    expect((await advance(order, farParcel.id, SHIPPED)).data).toMatchObject({
      shipping: "SHIPPED",
    });

    const { data: own } = await customer.orders({ id: order.id }).get();
    expect(own).toMatchObject({
      shipping: "SHIPPED",
      fulfillments: [
        { location: null, status: "SHIPPED", trackingNumber: "6A123" },
        { location: null, status: "SHIPPED", trackingNumber: "6A123" },
      ],
    });
  });

  test("a line split between two locations is shared out between the parcels", async () => {
    const shop = await openShop();
    const pepper = await shop.stockAt({ near: 2, far: 1 });
    const order = await shop.place([{ variantId: pepper.id, quantity: 3 }]);
    expect(parcelAt(order, shop.near).items).toMatchObject([{ quantity: 2 }]);
    expect(parcelAt(order, shop.far).items).toMatchObject([{ quantity: 1 }]);
  });

  test("counts the units of a line exactly, however large its stock", async () => {
    const shop = await openShop();
    const perUnit = 100_000_001;
    const { inventoryId } = await shop.stockAt({ near: 10 });
    const added = await inventories({ id: inventoryId }).patch({
      adjust: 9999 * perUnit,
      locationId: shop.near.id,
    });
    expect(added.error).toBeNull();
    const sack = await createLinkedVariant(testDb, [
      { inventoryId, quantityPerUnit: perUnit },
    ]);
    const order = await shop.place([{ variantId: sack.id, quantity: 9999 }]);
    expect(order.fulfillments).toMatchObject([{ items: [{ quantity: 9999 }] }]);
  });

  test("never counts units in the parcels of a line whose stocks are deleted", async () => {
    const shop = await openShop();
    const [jar, lid] = await Promise.all([
      shop.stockAt({ near: 3 }),
      shop.stockAt({ far: 6 }),
    ]);
    const set = await createLinkedVariant(testDb, [
      { inventoryId: jar.inventoryId, quantityPerUnit: 1 },
      { inventoryId: lid.inventoryId, quantityPerUnit: 2 },
    ]);
    const order = await shop.place([{ variantId: set.id, quantity: 3 }]);
    const parts = [{ quantity: null }];
    expect(order.fulfillments).toMatchObject([
      { items: parts },
      { items: parts },
    ]);
    for (const { id } of order.fulfillments) {
      for (const step of [{ status: "PREPARED" }, SHIPPED] as const) {
        // biome-ignore lint/performance/noAwaitInLoops: a parcel takes its steps one after the other
        expect((await advance(order, id, step)).error).toBeNull();
      }
    }
    for (const { productId } of [set, jar, lid]) {
      // biome-ignore lint/performance/noAwaitInLoops: one product after the other, as a merchant does
      expect((await products({ id: productId }).delete()).error).toBeNull();
    }
    const gone = await Promise.all(
      [jar, lid].map(({ inventoryId }) =>
        inventories({ id: inventoryId }).get(),
      ),
    );
    expect(gone.map(({ status }) => status)).toEqual([404, 404]);
    const { data: later } = await orders({ id: order.id }).get();
    expect(later?.fulfillments).toMatchObject([
      { items: parts },
      { items: parts },
    ]);
  });

  test("an item without a stock joins the first parcel, or makes one at the first location of the pool", async () => {
    const shop = await openShop();
    const [pepper, card] = await Promise.all([
      shop.stockAt({ far: 5 }),
      createLinkedVariant(testDb, []),
    ]);
    const together = await shop.place([
      { variantId: pepper.id, quantity: 1 },
      { variantId: card.id, quantity: 4 },
    ]);
    expect(together.fulfillments).toHaveLength(1);
    expect(
      parcelAt(together, shop.far)
        .items.map(({ quantity }) => quantity)
        .toSorted(),
    ).toEqual([1, 4]);

    const alone = await shop.place([{ variantId: card.id, quantity: 2 }]);
    const parcel = parcelAt(alone, shop.near);
    expect(alone.fulfillments).toHaveLength(1);
    expect(parcel.items).toMatchObject([{ quantity: 2 }]);
    expect(
      (await advance(alone, parcel.id, { status: "PREPARED" })).data,
    ).toMatchObject({ shipping: "PREPARED" });
    await expectNoDrift(testDb);
  });

  test("a pack is one entry in a parcel that holds it whole, and its items when it is split", async () => {
    const shop = await openShop();
    const [pepper, salt] = await Promise.all([
      shop.stockAt({ near: 2, far: 1 }),
      shop.stockAt({ near: 1, far: 1 }),
    ]);
    const { data: pack, error } = await products.post({
      kind: "BUNDLE",
      translations: translated(`coffret ${randomLowerString(8)}`),
      status: "PUBLISHED",
      images: [
        { position: 0, file: file(`${import.meta.dir}/../public/cumin.webp`) },
      ],
      variants: [
        {
          prices: priced(900),
          names: named("duo"),
          slots: [
            { quantity: 2, options: [{ variantId: pepper.id }] },
            { quantity: 1, options: [{ variantId: salt.id }] },
          ],
        },
      ],
    });
    expect(error).toBeNull();
    expectDefined(pack);
    const [variant] = pack.variants;
    expectDefined(variant);

    const whole = await shop.place([{ variantId: variant.id, quantity: 1 }]);
    expect(whole.fulfillments).toHaveLength(1);
    expect(parcelAt(whole, shop.near).items).toMatchObject([
      { orderItemId: whole.items[0]?.id, quantity: 1 },
    ]);

    const moved = await inventories({ id: pepper.inventoryId }).transfers.post({
      from: main.id,
      to: shop.near.id,
      quantity: 1,
    });
    expect(moved.error).toBeNull();
    const split = await shop.place([{ variantId: variant.id, quantity: 1 }]);
    const children = new Set(
      split.items.flatMap((item) => item.children.map(({ id }) => id)),
    );
    expect(split.fulfillments).toHaveLength(2);
    for (const { items } of split.fulfillments) {
      expect(items.length).toBeGreaterThan(0);
      expect(items.every(({ orderItemId }) => children.has(orderItemId))).toBe(
        true,
      );
    }
    expect((await orders({ id: split.id }).get()).data).not.toHaveProperty(
      "items.0.stock",
    );
  });

  test.each(["PENDING", "PREPARED", "SHIPPED", "DELIVERED"] as const)(
    "a refund cancels the parcels not shipped yet, with one %s",
    async (reached) => {
      const { far, near, order, pepper, salt, nearParcel } = await splitOrder();
      const steps = [
        { status: "PREPARED" },
        SHIPPED,
        { status: "DELIVERED" },
      ] as const;
      const taken = ["PENDING", "PREPARED", "SHIPPED", "DELIVERED"].indexOf(
        reached,
      );
      for (const step of steps.slice(0, taken)) {
        // biome-ignore lint/performance/noAwaitInLoops: a parcel takes its steps one after the other
        expect((await advance(order, nearParcel.id, step)).error).toBeNull();
      }
      const { data: refunded, error } = await orders({
        id: order.id,
      }).status.patch({ status: "REFUNDED" });
      expect(error).toBeNull();
      expectDefined(refunded);
      const gone = reached === "SHIPPED" || reached === "DELIVERED";
      expect(refunded.shipping).toBeNull();
      expect(parcelAt(refunded, near).status).toBe(
        gone ? reached : "CANCELLED",
      );
      expect(parcelAt(refunded, far).status).toBe("CANCELLED");
      expect(await levelsOf(pepper.inventoryId)).toMatchObject({
        [near.id]: { onHand: gone ? 1 : 3, reserved: 0 },
      });
      expect(await levelsOf(salt.inventoryId)).toMatchObject({
        [far.id]: { onHand: 3, reserved: 0 },
      });
      const { error: late } = await advance(order, nearParcel.id, {
        status: "DELIVERED",
      });
      expect(late).toMatchObject({
        status: 409,
        value: { code: "ORDER_NOT_PAID" },
      });
      await expectNoDrift(testDb);
    },
  );

  test("preparing a parcel while its order is refunded never takes its stock twice", async () => {
    const { near, order, pepper, nearParcel } = await splitOrder();
    const [prepared, refunded] = await race(
      testDb,
      inventoryTable,
      pepper.inventoryId,
      () => advance(order, nearParcel.id, { status: "PREPARED" }),
      () => orders({ id: order.id }).status.patch({ status: "REFUNDED" }),
    );
    expect(refunded.error).toBeNull();
    if (prepared.error) {
      expect(prepared.error).toMatchObject({
        status: 409,
        value: { code: "ORDER_NOT_PAID" },
      });
    }
    expect((await orders({ id: order.id }).get()).data).toMatchObject({
      status: "REFUNDED",
      fulfillments: [{ status: "CANCELLED" }, { status: "CANCELLED" }],
    });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [near.id]: { onHand: 3, reserved: 0 },
    });
    await expectNoDrift(testDb);
  });

  test("a parcel takes each step once under concurrent requests", async () => {
    const { near, order, pepper, nearParcel } = await splitOrder();
    const prepared = await Promise.all(
      [1, 2, 3].map(() =>
        advance(order, nearParcel.id, { status: "PREPARED" }),
      ),
    );
    expect(prepared.map(({ status }) => status).toSorted()).toEqual([
      200, 409, 409,
    ]);
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [near.id]: { onHand: 1, reserved: 0 },
    });
    const shipped = await Promise.all(
      ["A", "B", "C"].map((trackingNumber) =>
        advance(order, nearParcel.id, { status: "SHIPPED", trackingNumber }),
      ),
    );
    expect(shipped.map(({ status }) => status).toSorted()).toEqual([
      200, 409, 409,
    ]);
    const { data: kept } = await orders({ id: order.id }).get();
    expect(kept).toEqual(shipped.find(({ error }) => !error)?.data as Order);
  });

  test("both parcels of an order can be prepared at the same time", async () => {
    const { order, nearParcel, farParcel } = await splitOrder();
    const results = await Promise.all(
      [nearParcel, farParcel].map(({ id }) =>
        advance(order, id, { status: "PREPARED" }),
      ),
    );
    expect(results.map(({ status }) => status)).toEqual([200, 200]);
    expect((await orders({ id: order.id }).get()).data?.shipping).toBe(
      "PREPARED",
    );
  });

  test.each([
    ["PENDING", SHIPPED],
    ["PENDING", { status: "DELIVERED" }],
    ["PREPARED", { status: "PREPARED" }],
    ["PREPARED", { status: "DELIVERED" }],
    ["SHIPPED", { status: "PREPARED" }],
    ["SHIPPED", SHIPPED],
    ["DELIVERED", { status: "DELIVERED" }],
  ] as const)(
    "refuses a %s parcel %o, and writes nothing",
    async (from, to) => {
      const order = await createTestOrder(
        testDb,
        await createTestUser(testDb),
        "PAID",
        { shipping: from },
      );
      const { error } = await advance(order, order.fulfillmentId, to);
      expect(error).toMatchObject({
        status: 409,
        value: { code: "INVALID_FULFILLMENT_TRANSITION" },
      });
      expect((await orders({ id: order.id }).get()).data).toMatchObject({
        shipping: from,
        fulfillments: [{ status: from, trackingNumber: null, shippedAt: null }],
      });
    },
  );

  test.each(["PENDING", "CANCELLED", "REFUNDED"] as const)(
    "refuses to prepare a parcel of a %s order",
    async (status) => {
      const order = await createTestOrder(
        testDb,
        await createTestUser(testDb),
        status,
      );
      const { error } = await advance(order, order.fulfillmentId, {
        status: "PREPARED",
      });
      expect(error).toMatchObject({
        status: 409,
        value: { code: "ORDER_NOT_PAID" },
      });
    },
  );

  test("rejects the bodies that do not match a step, an unknown parcel and the parcel of another order", async () => {
    const id = Bun.randomUUIDv7();
    const [order, other] = await Promise.all(
      [1, 2].map(async () =>
        createTestOrder(testDb, await createTestUser(testDb), "PAID"),
      ),
    );
    expectDefined(order);
    expectDefined(other);
    const results = await Promise.all(
      [
        {},
        { status: "PENDING" },
        { status: "CANCELLED" },
        { status: "SHIPPED" },
        { status: "SHIPPED", trackingNumber: "" },
        { status: "SHIPPED", trackingNumber: "  " },
        { status: "DELIVERED", trackingNumber: "X" },
        { status: "PREPARED", locationId: id },
      ].map((body) => advance(order, order.fulfillmentId, body as never)),
    );
    expect(results.map(({ status }) => status)).toEqual(new Array(8).fill(422));
    const missing = await Promise.all([
      advance({ id }, order.fulfillmentId, { status: "PREPARED" }),
      advance(order, id, { status: "PREPARED" }),
      advance(order, other.fulfillmentId, { status: "PREPARED" }),
    ]);
    expect(missing.map(({ error }) => error)).toMatchObject([
      { status: 404, value: { code: "ORDER_NOT_FOUND" } },
      { status: 404, value: { code: "FULFILLMENT_NOT_FOUND" } },
      { status: 404, value: { code: "FULFILLMENT_NOT_FOUND" } },
    ]);
    expect((await orders({ id: other.id }).get()).data?.shipping).toBe(
      "PENDING",
    );
  });

  test("emails the customer once per parcel, with its contents and its own tracking number", async () => {
    const { order, nearParcel, farParcel } = await splitOrder();
    const { email } = order.user;
    const about = () =>
      sentEmails.filter(
        ({ to, subject }) =>
          to.includes(email) && subject.includes(`#${order.number}`),
      );
    await advance(order, nearParcel.id, { status: "PREPARED" });
    await advance(order, farParcel.id, { status: "PREPARED" });
    expect(about()).toEqual([]);

    const { error } = await advance(order, nearParcel.id, {
      status: "SHIPPED",
      trackingNumber: "TRACK-NEAR",
    });
    expect(error).toBeNull();
    const number = order.fulfillments.indexOf(nearParcel) + 1;
    const sent = lastEmailTo(email);
    expect(sent?.subject).toBe(
      `Votre commande #${order.number} : colis ${number} sur 2 expédié`,
    );
    expect(sent?.html).toContain("TRACK-NEAR");
    expect(sent?.html).toContain(nearParcel.items[0]?.productName as string);
    expect(sent?.html).not.toContain(nearParcel.location?.name as string);

    await advance(order, farParcel.id, {
      status: "SHIPPED",
      trackingNumber: "TRACK-FAR",
    });
    await advance(order, farParcel.id, { status: "DELIVERED" });
    expect(about()).toHaveLength(2);
    expect(lastEmailTo(email)?.html).toContain("TRACK-FAR");
    expect(lastEmailTo(email)?.html).not.toContain("TRACK-NEAR");
  });

  test("writes the email in the language of the order", async () => {
    expect((await locales.post({ code: "en" })).error).toBeNull();
    const userId = await createTestUser(testDb);
    const order = await createTestOrder(testDb, userId, "PAID", {
      locale: "en",
      shipping: "PREPARED",
    });
    const { data, error } = await advance(order, order.fulfillmentId, {
      status: "SHIPPED",
      trackingNumber: "TRACK-EN",
    });
    expect(error).toBeNull();
    expect(data?.shipping).toBe("SHIPPED");
    const sent = sentEmails.find(({ subject }) =>
      subject.includes(`#${order.number} has shipped`),
    );
    expect(sent?.html).toContain("Good news! Your order is on its way.");
    expect(sent?.html).toContain("TRACK-EN");
  });

  test("lists and counts the orders of one location by its own parcels, and of one store", async () => {
    const { far, near, order, store, farParcel, place, stockAt } =
      await splitOrder();
    const pepper = await stockAt({ near: 5 });
    const later = await place([{ variantId: pepper.id, quantity: 1 }]);
    const unpaid = await place([{ variantId: pepper.id, quantity: 1 }], false);
    await advance(order, farParcel.id, { status: "PREPARED" });

    const ids = async (query: OrderModel.getQuery) => {
      const { data, error } = await orders.get({ query });
      expect(error).toBeNull();
      return data?.map(({ id }) => id);
    };
    const storeId = store.id;
    const atNear = { locationId: near.id };
    const atFar = { locationId: far.id };
    expect(
      await Promise.all([
        ids(atNear),
        ids({ ...atNear, shipping: ["PENDING"], sortDir: "asc" }),
        ids({ ...atNear, shipping: ["PENDING"], take: 1, skip: 1 }),
        ids({ ...atNear, shipping: ["PREPARED"] }),
        ids(atFar),
        ids({ ...atFar, shipping: ["PENDING"] }),
        ids({ ...atFar, shipping: ["PREPARED"] }),
        ids({ storeId, shipping: ["PENDING"] }),
        ids({ storeId, shipping: ["PREPARED"] }),
        ids({ storeId, ...atNear, q: `${order.number}` }),
        ids({ storeId: spiceWorldStoreId, ...atNear }),
      ]),
    ).toEqual([
      [unpaid.id, later.id, order.id],
      [order.id, later.id],
      [order.id],
      [],
      [order.id],
      [],
      [order.id],
      [later.id, order.id],
      [],
      [order.id],
      [],
    ]);
    const [whole, nearby, away] = await Promise.all(
      [{ storeId }, atNear, atFar].map(async (query) => {
        const { data } = await orders.facets.get({ query });
        return data;
      }),
    );
    const { data: counted } = await orders.facets.get({
      query: { storeId, shipping: ["PENDING"] },
    });
    expect(counted?.status).toMatchObject({ PENDING: 1, PAID: 2 });
    expect(
      await ids({ storeId, shipping: ["PENDING"], status: ["PENDING"] }),
    ).toEqual([unpaid.id]);
    expect(await ids({ storeId, shipping: ["PENDING", "DELIVERED"] })).toEqual([
      later.id,
      order.id,
    ]);
    const none = { PENDING: 0, PREPARED: 0, SHIPPED: 0, DELIVERED: 0 };
    for (const facets of [whole, nearby]) {
      expect(facets).toMatchObject({
        status: { PENDING: 1, PAID: 2 },
        shipping: { ...none, PENDING: 2 },
        toPrepare: 2,
        toShip: 0,
        oldestToPrepare: order.paidAt,
      });
    }
    expect(away).toMatchObject({
      status: { PENDING: 0, PAID: 1 },
      shipping: { ...none, PREPARED: 1 },
      toPrepare: 0,
      toShip: 1,
      oldestToPrepare: null,
    });

    await orders({ id: order.id }).status.patch({ status: "REFUNDED" });
    expect(await ids({ ...atFar, status: ["REFUNDED"] })).toEqual([order.id]);
    expect(await ids({ ...atFar, shipping: ["PREPARED"] })).toEqual([]);
  });

  test("follows the parcel that holds a stock, not the other parcels of its order", async () => {
    const { far, near, order, pepper, salt, nearParcel } = await splitOrder();
    await advance(order, nearParcel.id, { status: "PREPARED" });
    const found = async (query: OrderModel.facetsQuery) => {
      const [{ data }, { data: facets }] = await Promise.all([
        orders.get({ query }),
        orders.facets.get({ query }),
      ]);
      return [
        data?.map(({ id }) => id),
        facets?.status.PAID,
        facets?.toPrepare,
        facets?.toShip,
      ];
    };
    const { inventoryId } = pepper;
    expect(
      await Promise.all([
        found({ inventoryId }),
        found({ inventoryId, shipping: ["PENDING"] }),
        found({ inventoryId, shipping: ["PREPARED"] }),
        found({ inventoryId: salt.inventoryId, shipping: ["PENDING"] }),
        found({ inventoryId, locationId: near.id }),
        found({ inventoryId, locationId: far.id }),
      ]),
    ).toEqual([
      [[order.id], 1, 0, 1],
      [[], 0, 0, 1],
      [[order.id], 1, 0, 1],
      [[order.id], 1, 1, 0],
      [[order.id], 1, 0, 1],
      [[], 0, 0, 0],
    ]);
  });

  test("never tells a customer where an order leaves from, even through a filter", async () => {
    const { customer, far, near, order } = await splitOrder();
    const lists = await Promise.all(
      [near.id, far.id, Bun.randomUUIDv7()].map((locationId) =>
        customer.orders.get({ query: { locationId } }),
      ),
    );
    for (const { data } of lists) {
      expect(data?.map(({ id }) => id)).toEqual([order.id]);
      expect(data?.[0]?.fulfillments.map(({ location }) => location)).toEqual([
        null,
        null,
      ]);
    }
  });

  test("keeps the steps of a parcel to the members, each merchant to its own", async () => {
    const order = await createTestOrder(
      testDb,
      await createTestUser(testDb),
      "PAID",
    );
    const [customer, other] = await Promise.all([
      createSession(testDb, "customer"),
      createSession(testDb, "member", { organization: "own" }),
    ]);
    const prepare = ({ cookie }: { cookie: string }) =>
      treaty(ordersRouter, { headers: { cookie } })
        .orders({ id: order.id })
        .fulfillments({ fulfillmentId: order.fulfillmentId })
        .patch({ status: "PREPARED" });
    expect((await prepare(customer)).status).toBe(403);
    expect((await prepare(other)).error).toMatchObject({
      status: 404,
      value: { code: "ORDER_NOT_FOUND" },
    });
    expect((await orders({ id: order.id }).get()).data?.shipping).toBe(
      "PENDING",
    );
  });

  test("reports the lists to refetch only when a step succeeds", async () => {
    const order = await createTestOrder(
      testDb,
      await createTestUser(testDb),
      "PAID",
    );
    const prepared = await advance(order, order.fulfillmentId, {
      status: "PREPARED",
    });
    const refused = await advance(order, order.fulfillmentId, {
      status: "PREPARED",
    });
    const refetched = prepared.response.headers.get("x-furin-queries");
    for (const list of ["/orders", "/orders/facets", "/inventories/facets"]) {
      expect(refetched).toContain(list);
    }
    expect(refused.status).toBe(409);
    expect(refused.response.headers.get("x-furin-queries")).toBeNull();
  });
});
