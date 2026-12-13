import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { cartRouter } from "@rechop/server/modules/carts";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import {
  locationRouter,
  stockPoolRouter,
} from "@rechop/server/modules/locations";
import { ordersRouter } from "@rechop/server/modules/orders";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";

import { priced, spiceWorldPriceListId, testDb } from "./setup";
import {
  createMember,
  createSessionCookie,
  createTestCategory,
  expectDefined,
  expectNoDrift,
  expectSingle,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  ownStock,
  randomLowerString,
  shippingAddress,
  translated,
} from "./utils/helper";
import { serveDomains } from "./utils/stores";

await mockUtapi();
const image = `${import.meta.dir}/public/cumin.webp`;
const query = { query: { locale: LOCALE } };
const member = { headers: { cookie: await createSessionCookie(testDb) } };
const { products } = treaty(productsRouter, member);
const { stores } = treaty(storeRouter, member);
const { inventories } = treaty(inventoryRouter, member);
const { locations } = treaty(locationRouter, member);
const pools = treaty(stockPoolRouter, member)["stock-pools"];
const admin = treaty(ordersRouter, member);
const anyone = treaty(storeRouter);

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
const [mainPoolId] = main.pools;
expectDefined(mainPoolId);

const createLocation = async () => {
  const { data, error } = await locations.post({
    name: `Dépôt ${randomLowerString(10)}`,
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const createPool = async (locationIds: string[]) => {
  const { data, error } = await pools.post({
    name: `Groupe ${randomLowerString(10)}`,
    locations: locationIds,
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const createProduct = async (quantity = 10, lowStockAt = 0) => {
  const category = await createTestCategory({ testDb });
  const { data, error } = await products.post({
    translations: translated(`poivre ${randomLowerString(8)}`),
    status: "PUBLISHED",
    categoryId: category.id,
    images: [{ position: 0, file: file(image) }],
    ...ownStock([
      {
        prices: priced(500),
        inventory: { quantity, lowStockAt },
        attributeValueIds: [],
      },
    ]),
  });
  expect(error).toBeNull();
  expectSingle(data);
  const [variant] = data.variants;
  const [inventory] = data.inventories;
  expectDefined(variant);
  expectDefined(inventory);
  return { id: data.id, variantId: variant.id, inventoryId: inventory.id };
};

const openShop = async (stockPoolId?: string) => {
  const handle = `shop-${randomLowerString(10)}`;
  const { data: store, error } = await stores.post({
    name: `Shop ${handle}`,
    handle,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    priceListId: spiceWorldPriceListId,
    ...(stockPoolId && { stockPoolId }),
  });
  expect(error).toBeNull();
  expectDefined(store);
  const host = `${handle}.example.com`;
  await serveDomains(testDb, store.id, { add: [host] });
  const headers = {
    cookie: await createSessionCookie(testDb, "customer"),
    [PUBLIC_ORIGIN_HEADER]: originOf(host),
  };
  return {
    id: store.id,
    stockPoolId: store.stockPoolId,
    shop: anyone.stores({ storeId: store.id }),
    cart: treaty(cartRouter, { headers }).stores({ storeId: store.id }).cart,
    orders: treaty(ordersRouter, { headers }).orders,
  };
};

type Shop = Awaited<ReturnType<typeof openShop>>;

const stateIn = async ({ shop }: Shop, productId: string) => {
  const [listed, page] = await Promise.all([
    shop.products.get({
      query: { locale: LOCALE, ids: [productId], take: 1 },
    }),
    shop.products({ id: productId }).get(query),
  ]);
  expect(listed.error).toBeNull();
  expect(page.error).toBeNull();
  expect(page.data?.stockState).toBe(listed.data?.[0]?.stockState);
  return listed.data?.[0]?.stockState;
};

const levelsOf = async (inventoryId: string) => {
  const { data, error } = await inventories({ id: inventoryId }).levels.get();
  expect(error).toBeNull();
  return Object.fromEntries(
    (data ?? []).map(({ locationId, onHand, reserved }) => [
      locationId,
      { onHand, reserved },
    ]),
  );
};

const transfer = (
  inventoryId: string,
  from: string,
  to: string,
  quantity: number,
) => inventories({ id: inventoryId }).transfers.post({ from, to, quantity });

const buy = ({ orders }: Shop, variantId: string, quantity: number) =>
  orders.checkout.post({
    items: [{ variantId, quantity }],
    shippingAddress,
    locale: LOCALE,
  });

const shipsFrom = (order: {
  items: { shipsFrom: { locationId: string; quantity: number }[] }[];
}) =>
  order.items.flatMap((item) =>
    item.shipsFrom.map(({ locationId, quantity }) => [locationId, quantity]),
  );

describe.concurrent("Stock locations", () => {
  test("an organization starts with one location and one pool, and keeps one of each", async () => {
    const { cookie } = await createMember(testDb);
    const own = { headers: { cookie } };
    const theirs = treaty(locationRouter, own).locations;
    const theirPools = treaty(stockPoolRouter, own)["stock-pools"];

    const { data: listed } = await theirs.get();
    expect(listed).toHaveLength(1);
    const [first] = listed ?? [];
    expectDefined(first);
    expect(first.name).toBe("Principal");
    const { data: pooled } = await theirPools.get();
    expect(pooled).toMatchObject([
      { name: "Principal", locations: [first.id], stores: [] },
    ]);
    const [pool] = pooled ?? [];
    expectDefined(pool);
    expect(first.pools).toEqual([pool.id]);

    expect(
      (await theirs({ locationId: first.id }).delete()).error,
    ).toMatchObject({ status: 409, value: { code: "LAST_LOCATION" } });
    expect(
      (await theirPools({ stockPoolId: pool.id }).delete()).error,
    ).toMatchObject({ status: 409, value: { code: "LAST_STOCK_POOL" } });

    const { data: second } = await theirs.post({ name: "Lyon" });
    expectDefined(second);
    expect(
      (await theirs({ locationId: first.id }).delete()).error,
    ).toMatchObject({ status: 409, value: { code: "LAST_POOL_LOCATION" } });
    const { data: both, error } = await theirPools({
      stockPoolId: pool.id,
    }).patch({ locations: [second.id, first.id] });
    expect(error).toBeNull();
    expect(both?.locations).toEqual([second.id, first.id]);
    expect((await theirs({ locationId: first.id }).delete()).error).toBeNull();
    expect((await theirPools.get()).data).toMatchObject([
      { locations: [second.id] },
    ]);
  });

  test("keeps the locations and pools of another organization out of reach", async () => {
    const { cookie } = await createMember(testDb);
    const own = { headers: { cookie } };
    const theirs = treaty(locationRouter, own).locations;
    const theirPools = treaty(stockPoolRouter, own)["stock-pools"];
    const [place, product, store] = await Promise.all([
      createLocation(),
      createProduct(),
      openShop(),
    ]);

    expect((await theirs.get()).data?.map(({ id }) => id)).not.toContain(
      place.id,
    );
    expect((await theirs({ locationId: place.id }).get()).status).toBe(404);
    expect(
      (await theirs({ locationId: place.id }).patch({ name: "Volé" })).status,
    ).toBe(404);
    expect((await theirs({ locationId: place.id }).delete()).status).toBe(404);
    expect(
      (await theirPools({ stockPoolId: mainPoolId }).patch({ name: "Volé" }))
        .status,
    ).toBe(404);
    expect(
      (await theirPools.post({ name: "Mixte", locations: [place.id] })).error,
    ).toMatchObject({
      status: 422,
      value: { code: "LOCATION_NOT_FOUND", ids: [place.id] },
    });

    const { data: foreign } = await theirs.get();
    const [theirPlace] = foreign ?? [];
    expectDefined(theirPlace);
    const [theirPool] = theirPlace.pools;
    expectDefined(theirPool);
    expect(
      (await transfer(product.inventoryId, main.id, theirPlace.id, 1)).error,
    ).toMatchObject({ status: 422, value: { code: "LOCATION_NOT_FOUND" } });
    expect(
      (
        await inventories({ id: product.inventoryId }).patch({
          adjust: 1,
          locationId: theirPlace.id,
        })
      ).error,
    ).toMatchObject({ status: 422, value: { code: "LOCATION_NOT_FOUND" } });
    expect(
      (await pools.post({ name: "Mixte", locations: [theirPlace.id] })).error,
    ).toMatchObject({ status: 422, value: { code: "LOCATION_NOT_FOUND" } });
    expect(
      (await stores({ storeId: store.id }).patch({ stockPoolId: theirPool }))
        .error,
    ).toMatchObject({ status: 422, value: { code: "STOCK_POOL_NOT_FOUND" } });
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [main.id]: { onHand: 10, reserved: 0 },
    });
  });

  test("creates, renames and deletes a location, and refuses a taken name", async () => {
    const place = await createLocation();
    expect(place.pools).toEqual([]);
    expect((await locations.post({ name: place.name })).error).toMatchObject({
      status: 409,
      value: { code: "LOCATION_NAME_TAKEN" },
    });
    const name = `Magasin ${randomLowerString(10)}`;
    const { data: renamed, error } = await locations({
      locationId: place.id,
    }).patch({ name });
    expect(error).toBeNull();
    expect(renamed).toMatchObject({ id: place.id, name });
    expect(
      (await locations({ locationId: main.id }).patch({ name })).error,
    ).toMatchObject({ status: 409, value: { code: "LOCATION_NAME_TAKEN" } });
    expect(
      (await locations({ locationId: place.id }).delete()).error,
    ).toBeNull();
    expect((await locations({ locationId: place.id }).get()).status).toBe(404);
  });

  test("counts and adjusts the stock of one location, and lists every level", async () => {
    const [place, product] = await Promise.all([
      createLocation(),
      createProduct(10),
    ]);
    const stock = inventories({ id: product.inventoryId });

    const { data: added, error } = await stock.patch({
      adjust: 5,
      locationId: place.id,
    });
    expect(error).toBeNull();
    expect(added?.quantity).toBe(15);
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [main.id]: { onHand: 10, reserved: 0 },
      [place.id]: { onHand: 5, reserved: 0 },
    });

    const { data: counted } = await stock.patch({
      count: 2,
      locationId: place.id,
    });
    expect(counted?.quantity).toBe(12);
    const { data: defaulted } = await stock.patch({ adjust: -4 });
    expect(defaulted?.quantity).toBe(8);
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [main.id]: { onHand: 6, reserved: 0 },
      [place.id]: { onHand: 2, reserved: 0 },
    });

    expect(
      (await stock.patch({ adjust: -3, locationId: place.id })).error,
    ).toMatchObject({ status: 409, value: { code: "INSUFFICIENT_STOCK" } });
    const missing = crypto.randomUUID();
    expect(
      (await stock.patch({ count: 1, locationId: missing })).error,
    ).toMatchObject({
      status: 422,
      value: { code: "LOCATION_NOT_FOUND", ids: [missing] },
    });
    expect((await stock.get()).data?.quantity).toBe(8);
    await expectNoDrift(testDb);
  });

  test("transfers stock between two locations without changing the total", async () => {
    const [place, product] = await Promise.all([
      createLocation(),
      createProduct(10),
    ]);
    const { data: moved, error } = await transfer(
      product.inventoryId,
      main.id,
      place.id,
      4,
    );
    expect(error).toBeNull();
    expect(moved?.quantity).toBe(10);
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [main.id]: { onHand: 6, reserved: 0 },
      [place.id]: { onHand: 4, reserved: 0 },
    });

    expect(
      (await transfer(product.inventoryId, main.id, place.id, 7)).error,
    ).toMatchObject({
      status: 409,
      value: { code: "INSUFFICIENT_STOCK", available: 6 },
    });
    expect(
      (await transfer(product.inventoryId, main.id, main.id, 1)).error,
    ).toMatchObject({ status: 422, value: { code: "SAME_LOCATION" } });
    const missing = crypto.randomUUID();
    expect(
      (await transfer(product.inventoryId, main.id, missing, 1)).error,
    ).toMatchObject({
      status: 422,
      value: { code: "LOCATION_NOT_FOUND", ids: [missing] },
    });
    expect(
      (await transfer(crypto.randomUUID(), main.id, place.id, 1)).status,
    ).toBe(404);
    expect(
      (await locations({ locationId: place.id }).delete()).error,
    ).toMatchObject({ status: 409, value: { code: "LOCATION_HOLDS_STOCK" } });

    expect(
      (await transfer(product.inventoryId, place.id, main.id, 4)).error,
    ).toBeNull();
    expect(
      (await locations({ locationId: place.id }).delete()).error,
    ).toBeNull();
    const levels = await levelsOf(product.inventoryId);
    expect(levels[main.id]).toEqual({ onHand: 10, reserved: 0 });
    expect(levels[place.id]).toBeUndefined();
    await expectNoDrift(testDb);
  });

  test("a store sells only the stock of its pool's locations", async () => {
    const [place, product] = await Promise.all([
      createLocation(),
      createProduct(10, 3),
    ]);
    const pool = await createPool([place.id]);
    const [central, local] = await Promise.all([openShop(), openShop(pool.id)]);
    expect(central.stockPoolId).toBe(mainPoolId);
    expect(local.stockPoolId).toBe(pool.id);
    expect(await stateIn(central, product.id)).toBe("in");
    expect(await stateIn(local, product.id)).toBe("out");
    expect((await buy(local, product.variantId, 1)).error).toMatchObject({
      status: 409,
      value: { code: "INSUFFICIENT_STOCK" },
    });

    expect(
      (await transfer(product.inventoryId, main.id, place.id, 3)).error,
    ).toBeNull();
    expect(await stateIn(central, product.id)).toBe("in");
    expect(await stateIn(local, product.id)).toBe("low");
    expect(
      (
        await local.cart.patch(
          { items: { add: [{ variantId: product.variantId, quantity: 4 }] } },
          query,
        )
      ).error,
    ).toMatchObject({
      status: 409,
      value: { code: "INSUFFICIENT_STOCK", available: 3 },
    });
    const { data: held, error: full } = await local.cart.patch(
      { items: { add: [{ variantId: product.variantId, quantity: 3 }] } },
      query,
    );
    expect(full).toBeNull();
    expect(held?.lines[0]).toMatchObject({ issue: null, quantity: 3 });
    expect((await buy(local, product.variantId, 4)).error).toMatchObject({
      status: 409,
      value: { code: "INSUFFICIENT_STOCK" },
    });

    const { data: bought, error } = await buy(local, product.variantId, 3);
    expect(error).toBeNull();
    expectDefined(bought);
    expect(shipsFrom(bought.order)).toEqual([[place.id, 3]]);
    expect(bought.order.items[0]?.shipsFrom[0]).toMatchObject({
      name: place.name,
      inventoryId: product.inventoryId,
    });
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [main.id]: { onHand: 7, reserved: 0 },
      [place.id]: { onHand: 3, reserved: 3 },
    });
    expect(await stateIn(local, product.id)).toBe("out");
    expect(await stateIn(central, product.id)).toBe("in");
    expect(
      (await transfer(product.inventoryId, place.id, main.id, 1)).error,
    ).toMatchObject({
      status: 409,
      value: { code: "INSUFFICIENT_STOCK", available: 0 },
    });
    expect(
      (
        await inventories({ id: product.inventoryId }).patch({
          count: 2,
          locationId: place.id,
        })
      ).error,
    ).toMatchObject({ status: 409 });

    const { error: cancelled } = await admin
      .orders({ id: bought.order.id })
      .status.patch({ status: "CANCELLED" });
    expect(cancelled).toBeNull();
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [main.id]: { onHand: 7, reserved: 0 },
      [place.id]: { onHand: 3, reserved: 0 },
    });
    expect(await stateIn(local, product.id)).toBe("low");
    await expectNoDrift(testDb);
  });

  test("an order takes a line from the first location that holds it whole, and splits it only when none does", async () => {
    const [first, second, product] = await Promise.all([
      createLocation(),
      createLocation(),
      createProduct(7),
    ]);
    const pool = await createPool([first.id, second.id]);
    const store = await openShop(pool.id);
    await transfer(product.inventoryId, main.id, first.id, 2);
    await transfer(product.inventoryId, main.id, second.id, 5);

    const { data: whole, error } = await buy(store, product.variantId, 4);
    expect(error).toBeNull();
    expectDefined(whole);
    expect(shipsFrom(whole.order)).toEqual([[second.id, 4]]);

    const { data: split, error: splitError } = await buy(
      store,
      product.variantId,
      3,
    );
    expect(splitError).toBeNull();
    expectDefined(split);
    expect(shipsFrom(split.order).toSorted()).toEqual(
      [
        [first.id, 2],
        [second.id, 1],
      ].toSorted(),
    );
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [first.id]: { onHand: 2, reserved: 2 },
      [second.id]: { onHand: 5, reserved: 5 },
    });
    expect((await buy(store, product.variantId, 1)).error).toMatchObject({
      status: 409,
      value: { code: "INSUFFICIENT_STOCK" },
    });

    const { data: read } = await admin.orders({ id: split.order.id }).get();
    expect(read && shipsFrom(read).toSorted()).toEqual(
      shipsFrom(split.order).toSorted(),
    );
    await admin
      .orders({ id: split.order.id })
      .status.patch({ status: "CANCELLED" });
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [first.id]: { onHand: 2, reserved: 0 },
      [second.id]: { onHand: 5, reserved: 4 },
    });
    expect(
      (await locations({ locationId: second.id }).delete()).error,
    ).toMatchObject({ status: 409, value: { code: "LOCATION_HOLDS_STOCK" } });
    await expectNoDrift(testDb);
  });

  test("a pack is in stock where the pool holds what it takes", async () => {
    const [place, salt, pepper] = await Promise.all([
      createLocation(),
      createProduct(10),
      createProduct(10),
    ]);
    const pool = await createPool([place.id]);
    const [central, local] = await Promise.all([openShop(), openShop(pool.id)]);
    const postPack = async (
      slots: { quantity: number; options: { variantId: string }[] }[],
    ) => {
      const { data, error } = await products.post({
        kind: "BUNDLE",
        translations: translated(`coffret ${randomLowerString(8)}`),
        status: "PUBLISHED",
        images: [{ position: 0, file: file(image) }],
        variants: [{ prices: priced(2000), names: named("coffret"), slots }],
      });
      expect(error).toBeNull();
      expectDefined(data);
      return data.id;
    };
    const [fixed, choice] = await Promise.all([
      postPack([
        { quantity: 1, options: [{ variantId: salt.variantId }] },
        { quantity: 1, options: [{ variantId: pepper.variantId }] },
      ]),
      postPack([
        {
          quantity: 1,
          options: [
            { variantId: salt.variantId },
            { variantId: pepper.variantId },
          ],
        },
      ]),
    ]);
    expect(await stateIn(central, fixed)).toBe("in");
    expect(await stateIn(central, choice)).toBe("in");
    expect(await stateIn(local, fixed)).toBe("out");
    expect(await stateIn(local, choice)).toBe("out");

    await transfer(salt.inventoryId, main.id, place.id, 2);
    expect(await stateIn(local, fixed)).toBe("out");
    expect(await stateIn(local, choice)).toBe("in");
    await transfer(pepper.inventoryId, main.id, place.id, 1);
    expect(await stateIn(local, fixed)).toBe("in");
    expect(await stateIn(central, fixed)).toBe("in");

    await transfer(salt.inventoryId, main.id, place.id, 8);
    expect(await stateIn(central, fixed)).toBe("out");
    expect(await stateIn(central, choice)).toBe("in");
    expect(await stateIn(local, fixed)).toBe("in");
    await expectNoDrift(testDb);
  });

  test("changing the locations of a pool changes what its stores sell", async () => {
    const [stocked, empty, product] = await Promise.all([
      createLocation(),
      createLocation(),
      createProduct(5),
    ]);
    const pool = await createPool([stocked.id]);
    const store = await openShop(pool.id);
    await transfer(product.inventoryId, main.id, stocked.id, 5);
    expect(await stateIn(store, product.id)).toBe("in");
    expect((await pools({ stockPoolId: pool.id }).get()).data).toMatchObject({
      locations: [stocked.id],
      stores: [store.id],
    });

    const edit = pools({ stockPoolId: pool.id });
    const { data: moved, error } = await edit.patch({ locations: [empty.id] });
    expect(error).toBeNull();
    expect(moved?.locations).toEqual([empty.id]);
    expect(await stateIn(store, product.id)).toBe("out");
    expect((await buy(store, product.variantId, 1)).error).toMatchObject({
      status: 409,
      value: { code: "INSUFFICIENT_STOCK" },
    });

    const { data: both } = await edit.patch({
      locations: [empty.id, stocked.id],
    });
    expect(both?.locations).toEqual([empty.id, stocked.id]);
    expect(await stateIn(store, product.id)).toBe("in");
    const { data: same } = await edit.patch({
      locations: [empty.id, stocked.id],
    });
    expect(same?.updatedAt).toEqual(both?.updatedAt);

    const missing = crypto.randomUUID();
    expect(
      (await edit.patch({ locations: [stocked.id, missing] })).error,
    ).toMatchObject({
      status: 422,
      value: { code: "LOCATION_NOT_FOUND", ids: [missing] },
    });
    expect((await edit.patch({ locations: [] })).status).toBe(422);
    expect((await edit.get()).data?.locations).toEqual([empty.id, stocked.id]);
    const { data: bought, error: sold } = await buy(
      store,
      product.variantId,
      2,
    );
    expect(sold).toBeNull();
    expect(bought && shipsFrom(bought.order)).toEqual([[stocked.id, 2]]);
    await expectNoDrift(testDb);
  });

  test("moves a store to another pool, and keeps a pool its stores still use", async () => {
    const [place, product] = await Promise.all([
      createLocation(),
      createProduct(5),
    ]);
    const pool = await createPool([place.id]);
    const store = await openShop();
    expect(await stateIn(store, product.id)).toBe("in");

    const { data: moved, error } = await stores({ storeId: store.id }).patch({
      stockPoolId: pool.id,
    });
    expect(error).toBeNull();
    expect(moved?.stockPoolId).toBe(pool.id);
    expect(await stateIn(store, product.id)).toBe("out");
    expect(
      (await pools({ stockPoolId: pool.id }).delete()).error,
    ).toMatchObject({ status: 409, value: { code: "STOCK_POOL_IN_USE" } });
    const missing = crypto.randomUUID();
    expect(
      (await stores({ storeId: store.id }).patch({ stockPoolId: missing }))
        .error,
    ).toMatchObject({ status: 422, value: { code: "STOCK_POOL_NOT_FOUND" } });

    await stores({ storeId: store.id }).patch({ stockPoolId: mainPoolId });
    expect(await stateIn(store, product.id)).toBe("in");
    expect((await pools({ stockPoolId: pool.id }).delete()).error).toBeNull();
    expect((await pools({ stockPoolId: pool.id }).get()).status).toBe(404);
    expect(
      (await pools.post({ name: pool.name, locations: [place.id] })).error,
    ).toBeNull();
    await expectNoDrift(testDb);
  });

  test("two stores on one pool never sell the same unit twice", async () => {
    const product = await createProduct(5);
    const [one, two] = await Promise.all([openShop(), openShop()]);
    const results = await Promise.all([
      buy(one, product.variantId, 3),
      buy(two, product.variantId, 3),
    ]);
    expect(results.map(({ status }) => status).toSorted()).toEqual([201, 409]);
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [main.id]: { onHand: 5, reserved: 3 },
    });
    await expectNoDrift(testDb);
  });

  test("a checkout and a transfer out of its pool never both take the stock", async () => {
    const [place, product, store] = await Promise.all([
      createLocation(),
      createProduct(3),
      openShop(),
    ]);
    const [bought, moved] = await Promise.all([
      buy(store, product.variantId, 3),
      transfer(product.inventoryId, main.id, place.id, 3),
    ]);
    expect([bought.status, moved.status].toSorted()).toEqual([200, 409]);
    expect([201, 409]).toContain(bought.status);
    const levels = await levelsOf(product.inventoryId);
    expect(levels).toMatchObject(
      bought.error
        ? { [place.id]: { onHand: 3, reserved: 0 } }
        : { [main.id]: { onHand: 3, reserved: 3 } },
    );
    await expectNoDrift(testDb);
  });

  test("a checkout and a change of its pool's locations leave the stock exact", async () => {
    const [stocked, other, product] = await Promise.all([
      createLocation(),
      createLocation(),
      createProduct(4),
    ]);
    const pool = await createPool([stocked.id]);
    const store = await openShop(pool.id);
    await transfer(product.inventoryId, main.id, stocked.id, 4);

    const [bought, changed] = await Promise.all([
      buy(store, product.variantId, 2),
      pools({ stockPoolId: pool.id }).patch({ locations: [other.id] }),
    ]);
    expect(changed.error).toBeNull();
    expect([201, 409]).toContain(bought.status);
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [stocked.id]: { onHand: 4, reserved: bought.error ? 0 : 2 },
    });
    expect(await stateIn(store, product.id)).toBe("out");
    await expectNoDrift(testDb);
  });
});
