import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { fulfillmentRouter } from "@rechop/server/modules/fulfillments";
import type * as FulfillmentModel from "@rechop/server/modules/fulfillments/model";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import { localeRouter } from "@rechop/server/modules/locales";
import {
  locationRouter,
  stockPoolRouter,
} from "@rechop/server/modules/locations";
import { ordersRouter } from "@rechop/server/modules/orders";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";

import { inventoryTable } from "../drizzle/schema";
import { priced, spiceWorldStoreId, testDb } from "./setup";
import { lastEmailTo, sentEmails } from "./utils/auth-services";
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
} from "./utils/helper";
import { serveDomains } from "./utils/stores";

await mockUtapi();
const member = { headers: { cookie: await createSessionCookie(testDb) } };
const { fulfillments } = treaty(fulfillmentRouter, member);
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

const parcelAt = (order: Order, location: { id: string }) => {
  const parcel = order.fulfillments.find(
    (one) => one.location?.id === location.id,
  );
  expectDefined(parcel);
  return parcel;
};

const advance = (id: string, body: FulfillmentModel.patchBody) =>
  fulfillments({ id }).patch(body);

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

describe.concurrent("Fulfillments", () => {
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

    const prepared = await advance(parcel.id, { status: "PREPARED" });
    expect(prepared.data).toMatchObject({
      status: "PREPARED",
      preparedAt: expect.any(Date),
      shippedAt: null,
      number: 1,
      parcels: 1,
      order: {
        id: order.id,
        storeId: shop.store.id,
        shipping: "PREPARED",
        shipTo: { name: shippingAddress.name, city: shippingAddress.city },
      },
    });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 3, reserved: 0 },
    });

    const shipped = await advance(parcel.id, SHIPPED);
    expect(shipped.data).toMatchObject({
      status: "SHIPPED",
      trackingNumber: "6A123",
      preparedAt: prepared.data?.preparedAt,
      shippedAt: expect.any(Date),
      deliveredAt: null,
    });
    const delivered = await advance(parcel.id, { status: "DELIVERED" });
    expect(delivered.data).toMatchObject({
      status: "DELIVERED",
      trackingNumber: "6A123",
      shippedAt: shipped.data?.shippedAt,
      deliveredAt: expect.any(Date),
      order: { shipping: "DELIVERED" },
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
      (await advance(nearParcel.id, { status: "PREPARED" })).data?.order,
    ).toMatchObject({ shipping: "PENDING" });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [near.id]: { onHand: 1, reserved: 0 },
    });
    expect(await levelsOf(salt.inventoryId)).toMatchObject({
      [far.id]: { onHand: 3, reserved: 1 },
    });
    expect((await advance(nearParcel.id, SHIPPED)).data?.order).toMatchObject({
      shipping: "PENDING",
    });
    expect(
      (await advance(farParcel.id, { status: "PREPARED" })).data,
    ).toMatchObject({ parcels: 2, order: { shipping: "PREPARED" } });
    expect((await advance(farParcel.id, SHIPPED)).data?.order).toMatchObject({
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
      (await advance(parcel.id, { status: "PREPARED" })).data,
    ).toMatchObject({ status: "PREPARED" });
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
        { position: 0, file: file(`${import.meta.dir}/public/cumin.webp`) },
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
        expect((await advance(nearParcel.id, step)).error).toBeNull();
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
      const { error: late } = await advance(nearParcel.id, {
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
      () => advance(nearParcel.id, { status: "PREPARED" }),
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
    const { near, pepper, nearParcel } = await splitOrder();
    const prepared = await Promise.all(
      [1, 2, 3].map(() => advance(nearParcel.id, { status: "PREPARED" })),
    );
    expect(prepared.map(({ status }) => status).toSorted()).toEqual([
      200, 409, 409,
    ]);
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [near.id]: { onHand: 1, reserved: 0 },
    });
    const shipped = await Promise.all(
      ["A", "B", "C"].map((trackingNumber) =>
        advance(nearParcel.id, { status: "SHIPPED", trackingNumber }),
      ),
    );
    expect(shipped.map(({ status }) => status).toSorted()).toEqual([
      200, 409, 409,
    ]);
    const { data: page } = await fulfillments.get({
      query: { locationId: near.id },
    });
    expect(page).toMatchObject([
      {
        trackingNumber: shipped.find(({ data }) => data)?.data?.trackingNumber,
      },
    ]);
  });

  test("both parcels of an order can be prepared at the same time", async () => {
    const { order, nearParcel, farParcel } = await splitOrder();
    const results = await Promise.all(
      [nearParcel, farParcel].map(({ id }) =>
        advance(id, { status: "PREPARED" }),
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
      const { error } = await advance(order.fulfillmentId, to);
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
      const { error } = await advance(order.fulfillmentId, {
        status: "PREPARED",
      });
      expect(error).toMatchObject({
        status: 409,
        value: { code: "ORDER_NOT_PAID" },
      });
    },
  );

  test("rejects the bodies that do not match a step, and an unknown parcel", async () => {
    const id = Bun.randomUUIDv7();
    const results = await Promise.all(
      [
        {},
        { status: "PENDING" },
        { status: "CANCELLED" },
        { status: "SHIPPED" },
        { status: "SHIPPED", trackingNumber: "" },
        { status: "DELIVERED", trackingNumber: "X" },
        { status: "PREPARED", locationId: id },
      ].map((body) => fulfillments({ id }).patch(body as never)),
    );
    expect(results.map(({ status }) => status)).toEqual(new Array(7).fill(422));
    const { error } = await advance(id, { status: "PREPARED" });
    expect(error).toMatchObject({
      status: 404,
      value: { code: "FULFILLMENT_NOT_FOUND" },
    });
  });

  test("emails the customer once per parcel, with its contents and its own tracking number", async () => {
    const { order, nearParcel, farParcel } = await splitOrder();
    const { email } = order.user;
    const about = () =>
      sentEmails.filter(
        ({ to, subject }) =>
          to.includes(email) && subject.includes(`#${order.number}`),
      );
    await advance(nearParcel.id, { status: "PREPARED" });
    await advance(farParcel.id, { status: "PREPARED" });
    expect(about()).toEqual([]);

    const { data: first } = await advance(nearParcel.id, {
      status: "SHIPPED",
      trackingNumber: "TRACK-NEAR",
    });
    expectDefined(first);
    const sent = lastEmailTo(email);
    expect(sent?.subject).toBe(
      `Votre commande #${order.number} : colis ${first.number} sur 2 expédié`,
    );
    expect(sent?.html).toContain("TRACK-NEAR");
    expect(sent?.html).toContain(nearParcel.items[0]?.productName as string);
    expect(sent?.html).not.toContain(first.location?.name as string);

    await advance(farParcel.id, {
      status: "SHIPPED",
      trackingNumber: "TRACK-FAR",
    });
    await advance(farParcel.id, { status: "DELIVERED" });
    expect(about()).toHaveLength(2);
    expect(lastEmailTo(email)?.html).toContain("TRACK-FAR");
    expect(lastEmailTo(email)?.html).not.toContain("TRACK-NEAR");
  });

  test("writes the email in the language of the order", async () => {
    expect((await locales.post({ code: "en" })).error).toBeNull();
    const userId = await createTestUser(testDb);
    const { number, fulfillmentId } = await createTestOrder(
      testDb,
      userId,
      "PAID",
      { locale: "en", shipping: "PREPARED" },
    );
    const { data, error } = await advance(fulfillmentId, {
      status: "SHIPPED",
      trackingNumber: "TRACK-EN",
    });
    expect(error).toBeNull();
    expect(data?.status).toBe("SHIPPED");
    const sent = sentEmails.find(({ subject }) =>
      subject.includes(`#${number} has shipped`),
    );
    expect(sent?.html).toContain("Good news! Your order is on its way.");
    expect(sent?.html).toContain("TRACK-EN");
  });

  test("lists and counts the parcels of one location or one store, paid orders only", async () => {
    const {
      far,
      near,
      order,
      store,
      customer,
      nearParcel,
      farParcel,
      place,
      stockAt,
    } = await splitOrder();
    const pepper = await stockAt({ near: 5 });
    const later = await place([{ variantId: pepper.id, quantity: 1 }]);
    await place([{ variantId: pepper.id, quantity: 1 }], false);
    await advance(farParcel.id, { status: "PREPARED" });

    const ids = async (query: FulfillmentModel.getQuery) => {
      const { data, error } = await fulfillments.get({ query });
      expect(error).toBeNull();
      return data?.map(({ id }) => id);
    };
    const laterId = later.fulfillments[0]?.id as string;
    const storeId = store.id;
    const number = `${order.number}`;
    expect(
      await Promise.all([
        ids({ locationId: near.id }),
        ids({ locationId: near.id, sortDir: "asc" }),
        ids({ locationId: near.id, take: 1, skip: 1 }),
        ids({ locationId: far.id }),
        ids({ locationId: far.id, status: ["PENDING"] }),
        ids({ storeId, status: ["PREPARED", "SHIPPED"] }),
        ids({ storeId, locationId: near.id, q: number }),
        ids({ storeId: spiceWorldStoreId, locationId: near.id }),
      ]),
    ).toEqual([
      [laterId, nearParcel.id],
      [nearParcel.id, laterId],
      [nearParcel.id],
      [farParcel.id],
      [],
      [farParcel.id],
      [nearParcel.id],
      [],
    ]);
    const [whole, atNear] = await Promise.all([
      fulfillments.facets.get({ query: { storeId } }),
      fulfillments.facets.get({ query: { locationId: near.id } }),
    ]);
    const none = { SHIPPED: 0, DELIVERED: 0, CANCELLED: 0 };
    expect(whole.data).toEqual({
      status: { ...none, PENDING: 2, PREPARED: 1 },
      oldestToPrepare: order.paidAt,
    });
    expect(atNear.data?.status).toEqual({ ...none, PENDING: 2, PREPARED: 0 });

    await orders({ id: order.id }).status.patch({ status: "REFUNDED" });
    expect(await ids({ locationId: far.id, status: ["CANCELLED"] })).toEqual([
      farParcel.id,
    ]);
    expect(customer.userId).toBe(order.user.id);
  });

  test("keeps the parcels to the members, each merchant to its own", async () => {
    const order = await createTestOrder(
      testDb,
      await createTestUser(testDb),
      "PAID",
    );
    const [customer, other] = await Promise.all([
      createSession(testDb, "customer"),
      createSession(testDb, "member", { organization: "own" }),
    ]);
    const asCustomer = treaty(fulfillmentRouter, {
      headers: { cookie: customer.cookie },
    }).fulfillments;
    const refused = await Promise.all([
      asCustomer.get({ query: {} }),
      asCustomer.facets.get({ query: {} }),
      asCustomer({ id: order.fulfillmentId }).patch({ status: "PREPARED" }),
    ]);
    expect(refused.map(({ status }) => status)).toEqual([403, 403, 403]);

    const theirs = treaty(fulfillmentRouter, {
      headers: { cookie: other.cookie },
    }).fulfillments;
    const [listed, counted, moved] = await Promise.all([
      theirs.get({ query: {} }),
      theirs.facets.get({ query: {} }),
      theirs({ id: order.fulfillmentId }).patch({ status: "PREPARED" }),
    ]);
    expect(listed.data).toEqual([]);
    expect(counted.data).toMatchObject({
      status: { PENDING: 0 },
      oldestToPrepare: null,
    });
    expect(moved.error).toMatchObject({
      status: 404,
      value: { code: "FULFILLMENT_NOT_FOUND" },
    });
  });

  test("reports the lists to refetch only when a step succeeds", async () => {
    const order = await createTestOrder(
      testDb,
      await createTestUser(testDb),
      "PAID",
    );
    const prepared = await advance(order.fulfillmentId, { status: "PREPARED" });
    const refused = await advance(order.fulfillmentId, { status: "PREPARED" });
    const refetched = prepared.response.headers.get("x-furin-queries");
    for (const list of [
      "/fulfillments",
      "/fulfillments/facets",
      "/orders/facets",
      "/inventories/facets",
    ]) {
      expect(refetched).toContain(list);
    }
    expect(refused.status).toBe(409);
    expect(refused.response.headers.get("x-furin-queries")).toBeNull();
  });
});
