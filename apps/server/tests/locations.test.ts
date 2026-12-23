import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import type * as InventoryModel from "@rechop/server/modules/inventories/model";
import {
  locationRouter,
  stockPoolRouter,
} from "@rechop/server/modules/locations";
import { MAX_LOCATIONS } from "@rechop/server/modules/locations/constants";
import { ordersRouter } from "@rechop/server/modules/orders";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import { eq } from "drizzle-orm";

import {
  fulfillmentTable,
  inventoryTable,
  locationTable,
  orderItemInventoryTable,
  orderItemTable,
  stockPoolTable,
  storeTable,
} from "../drizzle/schema";
import { priced, spiceWorldStoreId, testDb } from "./setup";
import {
  createMember,
  createSessionCookie,
  createTestCategory,
  expectDefined,
  expectNoDrift,
  expectSingle,
  file,
  FR_SHIPPING,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  ownStock,
  payOrder,
  race,
  randomLowerString,
  shippingAddress,
  shopperAt,
  translated,
} from "./utils/helper";
import { merchantTools } from "./utils/merchant";
import { recordPurges } from "./utils/storefront";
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

const createProduct = async (
  quantity = 10,
  lowStockAt = 0,
  locationId?: string,
) => {
  const category = await createTestCategory({ testDb });
  const { data, error } = await products.post({
    translations: translated(`poivre ${randomLowerString(8)}`),
    status: "PUBLISHED",
    categoryId: category.id,
    ...(locationId && { locationId }),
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

const createStock = async (quantity: number) => {
  const { data, error } = await inventories.post({
    name: `sac ${randomLowerString(8)}`,
    dimension: "COUNT",
    quantity,
    lowStockAt: 0,
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const createDrawing = async (perUnit: Record<string, number>) => {
  const category = await createTestCategory({ testDb });
  const { data, error } = await products.post({
    translations: translated(`cumin ${randomLowerString(8)}`),
    status: "PUBLISHED",
    categoryId: category.id,
    images: [{ position: 0, file: file(image) }],
    variants: [
      {
        prices: priced(500),
        attributeValueIds: [],
        stock: Object.entries(perUnit).map(
          ([inventoryId, quantityPerUnit]) => ({
            inventoryId,
            quantityPerUnit,
          }),
        ),
      },
    ],
  });
  expect(error).toBeNull();
  expectSingle(data);
  const [variant] = data.variants;
  expectDefined(variant);
  return variant.id;
};

const openShop = async (
  stockPoolId?: string,
  ownPrices = false,
  customer?: string,
) => {
  const handle = `shop-${randomLowerString(10)}`;
  const { data: store, error } = await stores.post({
    name: `Shop ${handle}`,
    handle,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency: "EUR",
    shipping: FR_SHIPPING,
    ...(!ownPrices && { prices: { shareWith: spiceWorldStoreId } }),
    ...(stockPoolId && { stockPoolId }),
  });
  expect(error).toBeNull();
  expectDefined(store);
  const host = `${handle}.example.com`;
  await serveDomains(testDb, store.id, { add: [host] });
  const headers = {
    cookie: customer ?? (await createSessionCookie(testDb, "customer")),
    [PUBLIC_ORIGIN_HEADER]: originOf(host),
  };
  const newcomer = async () =>
    await shopperAt(
      {
        cookie: await createSessionCookie(testDb, "customer"),
        [PUBLIC_ORIGIN_HEADER]: originOf(host),
      },
      store.id,
    );
  return {
    id: store.id,
    version: store.version,
    stockPoolId: store.stockPoolId,
    shop: anyone.stores({ storeId: store.id }),
    newcomer,
    ...(await shopperAt(headers, store.id)),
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

const buyAll = async (
  { newcomer }: Shop,
  items: { quantity: number; variantId: string }[],
) => {
  const { order } = await newcomer();
  return await order({ items, shippingAddress, locale: LOCALE });
};

const buy = (shop: Shop, variantId: string, quantity: number) =>
  buyAll(shop, [{ variantId, quantity }]);

const drawnBy = (orderId: string) =>
  testDb.db
    .select({
      variantId: orderItemTable.variantId,
      locationId: fulfillmentTable.locationId,
      quantity: orderItemInventoryTable.quantity,
    })
    .from(orderItemInventoryTable)
    .innerJoin(
      fulfillmentTable,
      eq(fulfillmentTable.id, orderItemInventoryTable.fulfillmentId),
    )
    .innerJoin(
      orderItemTable,
      eq(orderItemTable.id, orderItemInventoryTable.orderItemId),
    )
    .where(eq(fulfillmentTable.orderId, orderId));

const shipsFrom = async (orderId: string) => {
  const drawn = await drawnBy(orderId);
  return drawn
    .map(({ locationId, quantity }) => [locationId, quantity])
    .toSorted();
};

const splitByVariant = async (
  shop: Shop,
  items: { quantity: number; variantId: string }[],
) => {
  const { data, error } = await buyAll(shop, items);
  expect(error).toBeNull();
  expectDefined(data);
  const drawn = await drawnBy(data.order.id);
  return Object.fromEntries(
    data.order.items
      .flatMap((item) => [item, ...item.children])
      .map(({ variantId }) => [
        variantId,
        drawn
          .filter((row) => row.variantId === variantId)
          .reduce<Record<string, number>>((held, { locationId, quantity }) => {
            held[locationId] = (held[locationId] ?? 0) + quantity;
            return held;
          }, {}),
      ]),
  );
};

const setStatus = (orderId: string, status: "CANCELLED" | "REFUNDED") =>
  admin.orders({ id: orderId }).status.patch({ status });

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
      (
        await theirs({ locationId: place.id }).patch(
          { name: "Volé" },
          { headers: { "x-version": place.version } },
        )
      ).status,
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
      (
        await stores({ storeId: store.id }).patch(
          { stockPoolId: theirPool },
          { headers: { "x-version": store.version } },
        )
      ).error,
    ).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            {
              code: "STOCK_POOL_NOT_FOUND",
              field: "stockPoolId",
              ids: [theirPool],
            },
          ],
        },
      },
    });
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
    }).patch({ name }, { headers: { "x-version": place.version } });
    expect(error).toBeNull();
    expect(renamed).toMatchObject({ id: place.id, name });
    expect(
      (
        await locations({ locationId: main.id }).patch(
          { name },
          { headers: { "x-version": main.version } },
        )
      ).error,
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

  test("a line that draws on two stocks leaves from the first location that holds both", async () => {
    const [first, second, category] = await Promise.all([
      createLocation(),
      createLocation(),
      createTestCategory({ testDb }),
    ]);
    const pool = await createPool([first.id, second.id]);
    const store = await openShop(pool.id);
    const { data, error } = await products.post({
      translations: translated(`coffret ${randomLowerString(8)}`),
      status: "PUBLISHED",
      categoryId: category.id,
      images: [{ position: 0, file: file(image) }],
      inventories: ["pot", "poudre"].map((name) => ({
        ref: name,
        name,
        dimension: "COUNT" as const,
        quantity: 3,
        lowStockAt: 0,
      })),
      variants: [
        {
          prices: priced(500),
          attributeValueIds: [],
          stock: [
            { ref: "pot", quantityPerUnit: 1 },
            { ref: "poudre", quantityPerUnit: 1 },
          ],
        },
      ],
    });
    expect(error).toBeNull();
    expectSingle(data);
    const [variant] = data.variants;
    const jar = data.inventories.find(({ name }) => name === "pot");
    const powder = data.inventories.find(({ name }) => name === "poudre");
    expectDefined(variant);
    expectDefined(jar);
    expectDefined(powder);
    await transfer(jar.id, main.id, first.id, 2);
    await transfer(jar.id, main.id, second.id, 1);
    await transfer(powder.id, main.id, first.id, 1);
    await transfer(powder.id, main.id, second.id, 2);

    const { data: whole } = await buy(store, variant.id, 1);
    expectDefined(whole);
    expect(await shipsFrom(whole.order.id)).toEqual([
      [first.id, 1],
      [first.id, 1],
    ]);
    const { data: next } = await buy(store, variant.id, 1);
    expectDefined(next);
    expect(await shipsFrom(next.order.id)).toEqual([
      [second.id, 1],
      [second.id, 1],
    ]);
    const { data: split } = await buy(store, variant.id, 1);
    expectDefined(split);
    expect(await shipsFrom(split.order.id)).toEqual(
      [
        [first.id, 1],
        [second.id, 1],
      ].toSorted(),
    );
    await expectNoDrift(testDb);
  });

  const listAt = async (filter: InventoryModel.getQuery) => {
    const { data, error } = await inventories.get({ query: filter });
    expect(error).toBeNull();
    expectDefined(data);
    return data;
  };
  const countAt = async (filter: InventoryModel.facetsQuery) => {
    const { data, error } = await inventories.facets.get({ query: filter });
    expect(error).toBeNull();
    expectDefined(data);
    return data;
  };
  const sharedStock = async (
    name: string,
    quantity: number,
    locationId?: string,
  ) => {
    const { data, error } = await inventories.post({
      name,
      dimension: "COUNT",
      quantity,
      lowStockAt: 5,
      ...(locationId && { locationId }),
    });
    expect(error).toBeNull();
    expectDefined(data);
    return data;
  };

  test("lists what one location holds, with its own quantities, alerts and counters", async () => {
    const prefix = randomLowerString(12);
    const lyon = await createLocation();
    const [moved, kept, there] = await Promise.all([
      sharedStock(`${prefix} a`, 50),
      sharedStock(`${prefix} b`, 40),
      sharedStock(`${prefix} c`, 4, lyon.id),
    ]);
    const { error } = await inventories({ id: moved.id }).transfers.post({
      from: main.id,
      to: lyon.id,
      quantity: 50,
    });
    expect(error).toBeNull();

    const [everywhere, here, at, outHere, outEverywhere] = await Promise.all([
      listAt({ name: prefix }),
      listAt({ name: prefix, locationId: main.id }),
      listAt({ name: prefix, locationId: lyon.id }),
      listAt({ name: prefix, locationId: main.id, state: "out" }),
      listAt({ name: prefix, state: "out" }),
    ]);
    const figures = (stocks: InventoryModel.inventoryResult[]) =>
      stocks.map(({ id, quantity, state }) => ({ id, quantity, state }));
    expect(figures(everywhere)).toEqual([
      { id: there.id, quantity: 4, state: "low" },
      { id: moved.id, quantity: 50, state: "in" },
      { id: kept.id, quantity: 40, state: "in" },
    ]);
    expect(figures(here)).toEqual([
      { id: moved.id, quantity: 0, state: "out" },
      { id: kept.id, quantity: 40, state: "in" },
    ]);
    expect(figures(at)).toEqual([
      { id: there.id, quantity: 4, state: "low" },
      { id: moved.id, quantity: 50, state: "in" },
    ]);
    expect(figures(outHere)).toEqual([
      { id: moved.id, quantity: 0, state: "out" },
    ]);
    expect(outEverywhere).toEqual([]);

    const [total, counted, countedAt] = await Promise.all([
      countAt({ name: prefix }),
      countAt({ name: prefix, locationId: main.id }),
      countAt({ name: prefix, locationId: lyon.id }),
    ]);
    expect(total.state).toEqual({ all: 3, out: 0, low: 1 });
    expect(counted.state).toEqual({ all: 2, out: 1, low: 0 });
    expect(countedAt.state).toEqual({ all: 2, out: 0, low: 1 });
  });

  test("lists an empty stock at the location it was created at, from its product or alone", async () => {
    const lyon = await createLocation();
    const [shared, product] = await Promise.all([
      sharedStock(randomLowerString(12), 0, lyon.id),
      createProduct(0, 0, lyon.id),
    ]);
    const { data: owned } = await inventories({
      id: product.inventoryId,
    }).get();
    expectDefined(owned);
    const listed = await listAt({ locationId: lyon.id });
    expect(listed).toHaveLength(2);
    expect(listed).toEqual(expect.arrayContaining([shared, owned]));
    expect((await countAt({ locationId: lyon.id })).state).toEqual({
      all: 2,
      out: 2,
      low: 0,
    });
    expect(await listAt({ name: shared.name, locationId: main.id })).toEqual(
      [],
    );
  });

  test("lists at the first location alone a stock that belongs to no location", async () => {
    const name = randomLowerString(12);
    const [gone, lyon] = await Promise.all([
      createLocation(),
      createLocation(),
    ]);
    const stock = await sharedStock(name, 0, gone.id);
    expect(
      (await locations({ locationId: gone.id }).delete()).error,
    ).toBeNull();
    const [first, other] = await Promise.all([
      listAt({ name, locationId: main.id }),
      listAt({ name, locationId: lyon.id }),
    ]);
    expect(first).toEqual([stock]);
    expect(other).toEqual([]);

    await inventories({ id: stock.id }).patch({
      count: 3,
      locationId: lyon.id,
    });
    const [firstAfter, otherAfter] = await Promise.all([
      listAt({ name, locationId: main.id }),
      listAt({ name, locationId: lyon.id }),
    ]);
    expect(firstAfter).toEqual([]);
    expect(otherAfter).toMatchObject([{ quantity: 3, state: "low" }]);
  });

  test("pages through the stocks in one order, in total and at a location", async () => {
    const prefix = randomLowerString(12);
    const lyon = await createLocation();
    const stocks = await Promise.all(
      (
        [
          ["e", 50],
          ["d", 0],
          ["c", 4],
          ["b", 50],
          ["a", 4],
        ] as const
      ).map(([name, quantity]) =>
        sharedStock(`${prefix} ${name}`, quantity, lyon.id),
      ),
    );
    const ordered = ["d", "a", "c", "b", "e"].map((name) =>
      stocks.find((stock) => stock.name === `${prefix} ${name}`),
    );
    for (const locationId of [undefined, lyon.id]) {
      // biome-ignore lint/performance/noAwaitInLoops: each view is read in turn, so a failure names it
      const pages = await Promise.all(
        [0, 2, 4, 6].map((skip) =>
          listAt({ name: prefix, locationId, skip, take: 2 }),
        ),
      );
      expect(pages.map((page) => page.length)).toEqual([2, 2, 1, 0]);
      expect(pages.flat()).toEqual(
        ordered.filter((stock) => stock !== undefined),
      );
    }
  });

  test("gives a stock one location holds alone the same state there as in total", async () => {
    const lyon = await createLocation();
    const stocks = await Promise.all(
      [4, 5, 6, 60].map(async (quantity) => {
        const { inventoryId } = await createProduct(quantity, 5, lyon.id);
        const { data } = await inventories({ id: inventoryId }).get();
        expectDefined(data);
        return data;
      }),
    );
    expect(stocks.map(({ state }) => state)).toEqual([
      "low",
      "low",
      "in",
      "in",
    ]);
    const listed = await listAt({ locationId: lyon.id });
    expect(listed).toHaveLength(stocks.length);
    expect(listed).toEqual(expect.arrayContaining(stocks));
  });

  test("counts the reservations and the open orders of the location that ships them", async () => {
    const lyon = await createLocation();
    const pool = await createPool([lyon.id]);
    const { inventoryId, variantId } = await createProduct(10, 0, lyon.id);
    await inventories({ id: inventoryId }).patch({ adjust: 5 });
    const shop = await openShop(pool.id);
    expect((await buy(shop, variantId, 2)).status).toBe(201);
    const { data: stock } = await inventories({ id: inventoryId }).get();
    expectDefined(stock);
    const name = stock.productName ?? stock.name;
    const [[there], [here], countedThere, countedHere] = await Promise.all([
      listAt({ name, locationId: lyon.id }),
      listAt({ name, locationId: main.id }),
      countAt({ name, locationId: lyon.id }),
      countAt({ name, locationId: main.id }),
    ]);
    expect(there).toMatchObject({ quantity: 8, reserved: 2 });
    expect(here).toMatchObject({ quantity: 5, reserved: 0 });
    expect(countedThere).toMatchObject({ reserved: 1, openOrders: 1 });
    expect(countedHere).toMatchObject({ reserved: 0, openOrders: 0 });
  });

  test("shows another organization none of the stocks of a location", async () => {
    const name = randomLowerString(12);
    await sharedStock(name, 3);
    const { cookie } = await createMember(testDb);
    const theirs = treaty(inventoryRouter, { headers: { cookie } }).inventories;
    const [listed, counted] = await Promise.all([
      theirs.get({ query: { name, locationId: main.id } }),
      theirs.facets.get({ query: { name, locationId: main.id } }),
    ]);
    expect(listed.data).toEqual([]);
    expect(counted.data?.state).toEqual({ all: 0, out: 0, low: 0 });
  });

  test("refuses a location id that is not in lower case, instead of calling it unknown", async () => {
    const product = await createProduct(1);
    const { error } = await inventories({ id: product.inventoryId }).patch({
      adjust: 1,
      locationId: main.id.toUpperCase(),
    });
    expect(error?.status).toBe(422);
    expect(error).not.toMatchObject({ value: { code: "PATCH_REJECTED" } });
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
    expect(await shipsFrom(bought.order.id)).toEqual([[place.id, 3]]);
    const { data: seen } = await admin.orders({ id: bought.order.id }).get();
    expect(seen?.fulfillments).toMatchObject([
      {
        location: { id: place.id, name: place.name },
        status: "PENDING",
        items: [{ quantity: 3 }],
      },
    ]);
    expect(bought.order.fulfillments).toHaveLength(1);
    expect(bought.order.fulfillments[0]).not.toHaveProperty("location");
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
    expect(await shipsFrom(whole.order.id)).toEqual([[second.id, 4]]);

    const { data: split, error: splitError } = await buy(
      store,
      product.variantId,
      3,
    );
    expect(splitError).toBeNull();
    expectDefined(split);
    expect(await shipsFrom(split.order.id)).toEqual(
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

    await setStatus(split.order.id, "CANCELLED");
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [first.id]: { onHand: 2, reserved: 0 },
      [second.id]: { onHand: 5, reserved: 4 },
    });
    expect(
      (await locations({ locationId: second.id }).delete()).error,
    ).toMatchObject({ status: 409, value: { code: "LOCATION_HOLDS_STOCK" } });
    await expectNoDrift(testDb);
  });

  test("an order leaves whole from the one location that holds all of it, even a later one", async () => {
    const [first, second, salt, pepper] = await Promise.all([
      createLocation(),
      createLocation(),
      createProduct(),
      createProduct(),
    ]);
    const pool = await createPool([first.id, second.id]);
    const store = await openShop(pool.id);
    await transfer(salt.inventoryId, main.id, first.id, 5);
    await transfer(salt.inventoryId, main.id, second.id, 5);
    await transfer(pepper.inventoryId, main.id, second.id, 5);

    expect(
      await splitByVariant(store, [
        { variantId: salt.variantId, quantity: 2 },
        { variantId: pepper.variantId, quantity: 1 },
      ]),
    ).toEqual({
      [salt.variantId]: { [second.id]: 2 },
      [pepper.variantId]: { [second.id]: 1 },
    });
    expect(await levelsOf(salt.inventoryId)).toMatchObject({
      [first.id]: { onHand: 5, reserved: 0 },
      [second.id]: { onHand: 5, reserved: 2 },
    });
    expect(
      await splitByVariant(store, [{ variantId: salt.variantId, quantity: 2 }]),
    ).toEqual({ [salt.variantId]: { [first.id]: 2 } });
    await expectNoDrift(testDb);
  });

  test("an order no location holds leaves from the one with the most whole lines, then the pool's first", async () => {
    const [first, second, third, salt, pepper, cumin] = await Promise.all([
      createLocation(),
      createLocation(),
      createLocation(),
      createProduct(),
      createProduct(),
      createProduct(),
    ]);
    const pool = await createPool([first.id, second.id, third.id]);
    const store = await openShop(pool.id);
    await transfer(salt.inventoryId, main.id, first.id, 3);
    await transfer(salt.inventoryId, main.id, third.id, 3);
    await transfer(pepper.inventoryId, main.id, second.id, 3);
    await transfer(pepper.inventoryId, main.id, third.id, 3);
    await transfer(cumin.inventoryId, main.id, first.id, 3);
    await transfer(cumin.inventoryId, main.id, second.id, 3);

    expect(
      await splitByVariant(store, [
        { variantId: pepper.variantId, quantity: 1 },
        { variantId: salt.variantId, quantity: 1 },
        { variantId: cumin.variantId, quantity: 1 },
      ]),
    ).toEqual({
      [salt.variantId]: { [first.id]: 1 },
      [cumin.variantId]: { [first.id]: 1 },
      [pepper.variantId]: { [second.id]: 1 },
    });
    await expectNoDrift(testDb);
  });

  test("a later location that covers more whole lines goes before the pool's first", async () => {
    const [first, second, salt, pepper, cumin] = await Promise.all([
      createLocation(),
      createLocation(),
      createProduct(),
      createProduct(),
      createProduct(),
    ]);
    const pool = await createPool([first.id, second.id]);
    const store = await openShop(pool.id);
    await transfer(salt.inventoryId, main.id, first.id, 3);
    await transfer(pepper.inventoryId, main.id, first.id, 3);
    await transfer(pepper.inventoryId, main.id, second.id, 3);
    await transfer(cumin.inventoryId, main.id, second.id, 3);
    const basil = await createProduct();
    await transfer(basil.inventoryId, main.id, second.id, 3);

    expect(
      await splitByVariant(
        store,
        [salt, pepper, cumin, basil].map(({ variantId }) => ({
          variantId,
          quantity: 1,
        })),
      ),
    ).toEqual({
      [salt.variantId]: { [first.id]: 1 },
      [pepper.variantId]: { [second.id]: 1 },
      [cumin.variantId]: { [second.id]: 1 },
      [basil.variantId]: { [second.id]: 1 },
    });
    await expectNoDrift(testDb);
  });

  test("a line no location holds is split over the fewest, starting with those the order already uses", async () => {
    const [first, second, third, salt, pepper] = await Promise.all([
      createLocation(),
      createLocation(),
      createLocation(),
      createProduct(9),
      createProduct(),
    ]);
    const pool = await createPool([first.id, second.id, third.id]);
    const store = await openShop(pool.id);
    await transfer(salt.inventoryId, main.id, first.id, 2);
    await transfer(salt.inventoryId, main.id, second.id, 4);
    await transfer(salt.inventoryId, main.id, third.id, 3);
    await transfer(pepper.inventoryId, main.id, third.id, 1);

    expect(
      await splitByVariant(store, [
        { variantId: salt.variantId, quantity: 7 },
        { variantId: pepper.variantId, quantity: 1 },
      ]),
    ).toEqual({
      [salt.variantId]: { [second.id]: 4, [third.id]: 3 },
      [pepper.variantId]: { [third.id]: 1 },
    });
    await expectNoDrift(testDb);
  });

  test("lines on one stock are not split when the locations can hold each whole", async () => {
    const [first, second] = await Promise.all([
      createLocation(),
      createLocation(),
    ]);
    const pool = await createPool([first.id, second.id]);
    const store = await openShop(pool.id);
    const [bag, jar] = await Promise.all([createStock(15), createStock(2)]);
    const [small, large] = await Promise.all([
      createDrawing({ [bag.id]: 5, [jar.id]: 1 }),
      createDrawing({ [bag.id]: 10 }),
    ]);
    await transfer(bag.id, main.id, first.id, 10);
    await transfer(bag.id, main.id, second.id, 5);
    await transfer(jar.id, main.id, first.id, 1);
    await transfer(jar.id, main.id, second.id, 1);
    expect(
      await splitByVariant(store, [
        { variantId: small, quantity: 1 },
        { variantId: large, quantity: 1 },
      ]),
    ).toEqual({
      [small]: { [second.id]: 6 },
      [large]: { [first.id]: 10 },
    });

    const tin = await createStock(13);
    const [six, two, five] = await Promise.all(
      [6, 2, 5].map((perUnit) => createDrawing({ [tin.id]: perUnit })),
    );
    expectDefined(six);
    expectDefined(two);
    expectDefined(five);
    await transfer(tin.id, main.id, first.id, 7);
    await transfer(tin.id, main.id, second.id, 6);
    expect(
      await splitByVariant(store, [
        { variantId: six, quantity: 1 },
        { variantId: two, quantity: 1 },
        { variantId: five, quantity: 1 },
      ]),
    ).toEqual({
      [six]: { [second.id]: 6 },
      [two]: { [first.id]: 2 },
      [five]: { [first.id]: 5 },
    });

    const crate = await createStock(30);
    await transfer(crate.id, main.id, first.id, 16);
    await transfer(crate.id, main.id, second.id, 14);
    const sized = await Promise.all(
      [7, 5, 4, 8, 6].map((perUnit) => createDrawing({ [crate.id]: perUnit })),
    );
    const split = await splitByVariant(
      store,
      sized.map((variantId) => ({ variantId, quantity: 1 })),
    );
    expect(sized.map((variantId) => split[variantId])).toEqual([
      { [first.id]: 7 },
      { [first.id]: 5 },
      { [first.id]: 4 },
      { [second.id]: 8 },
      { [second.id]: 6 },
    ]);
    await expectNoDrift(testDb);
  });

  test("a split line keeps each unit whole, and cuts one only when the pool leaves no other way", async () => {
    const [first, second] = await Promise.all([
      createLocation(),
      createLocation(),
    ]);
    const pool = await createPool([first.id, second.id]);
    const store = await openShop(pool.id);
    const [bag, jar, sack] = await Promise.all([
      createStock(400),
      createStock(4),
      createStock(200),
    ]);
    const [potted, loose] = await Promise.all([
      createDrawing({ [bag.id]: 100, [jar.id]: 1 }),
      createDrawing({ [sack.id]: 100 }),
    ]);
    await transfer(bag.id, main.id, first.id, 150);
    await transfer(bag.id, main.id, second.id, 250);
    await transfer(jar.id, main.id, first.id, 2);
    await transfer(jar.id, main.id, second.id, 2);
    expect(
      await splitByVariant(store, [{ variantId: potted, quantity: 3 }]),
    ).toEqual({ [potted]: { [first.id]: 101, [second.id]: 202 } });
    expect(await levelsOf(bag.id)).toMatchObject({
      [first.id]: { reserved: 100 },
      [second.id]: { reserved: 200 },
    });
    expect(await levelsOf(jar.id)).toMatchObject({
      [first.id]: { reserved: 1 },
      [second.id]: { reserved: 2 },
    });

    await transfer(sack.id, main.id, first.id, 130);
    await transfer(sack.id, main.id, second.id, 70);
    expect(
      await splitByVariant(store, [{ variantId: loose, quantity: 2 }]),
    ).toEqual({ [loose]: { [first.id]: 130, [second.id]: 70 } });
    await expectNoDrift(testDb);
  });

  test("a pack stays in one parcel when a location holds all its items, and splits by item otherwise", async () => {
    const [first, second, salt, pepper, cumin] = await Promise.all([
      createLocation(),
      createLocation(),
      createProduct(),
      createProduct(),
      createProduct(),
    ]);
    const pool = await createPool([first.id, second.id]);
    const store = await openShop(pool.id);
    const { data: pack, error } = await products.post({
      kind: "BUNDLE",
      translations: translated(`coffret ${randomLowerString(8)}`),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(image) }],
      variants: [
        {
          prices: priced(2000),
          names: named("coffret"),
          slots: [salt, pepper].map(({ variantId }) => ({
            quantity: 1,
            options: [{ variantId }],
          })),
        },
      ],
    });
    expect(error).toBeNull();
    expectDefined(pack);
    const [packVariant] = pack.variants;
    expectDefined(packVariant);
    await transfer(cumin.inventoryId, main.id, first.id, 5);
    await transfer(salt.inventoryId, main.id, first.id, 5);
    await transfer(salt.inventoryId, main.id, second.id, 1);
    await transfer(pepper.inventoryId, main.id, second.id, 5);

    const items = [
      { variantId: packVariant.id, quantity: 1 },
      { variantId: cumin.variantId, quantity: 1 },
    ];
    expect(await splitByVariant(store, items)).toEqual({
      [packVariant.id]: {},
      [salt.variantId]: { [second.id]: 1 },
      [pepper.variantId]: { [second.id]: 1 },
      [cumin.variantId]: { [first.id]: 1 },
    });
    expect(await splitByVariant(store, items)).toEqual({
      [packVariant.id]: {},
      [salt.variantId]: { [first.id]: 1 },
      [pepper.variantId]: { [second.id]: 1 },
      [cumin.variantId]: { [first.id]: 1 },
    });

    const [both, one] = await Promise.all([createLocation(), createLocation()]);
    const pair = await createPool([both.id, one.id]);
    await transfer(salt.inventoryId, main.id, both.id, 1);
    await transfer(salt.inventoryId, main.id, one.id, 1);
    await transfer(pepper.inventoryId, main.id, both.id, 1);
    const { data: placed } = await buyAll(await openShop(pair.id), [
      { variantId: salt.variantId, quantity: 1 },
      { variantId: packVariant.id, quantity: 1 },
    ]);
    expectDefined(placed);
    const { data: order } = await admin.orders({ id: placed.order.id }).get();
    expectDefined(order);
    const itemOf = (variantId: string) =>
      order.items.find((item) => item.variantId === variantId)?.id ?? null;
    expect(
      Object.fromEntries(
        order.fulfillments.map(({ location, items: held }) => [
          location.id,
          held.map(({ orderItemId, quantity }) => [orderItemId, quantity]),
        ]),
      ),
    ).toEqual({
      [both.id]: [[itemOf(packVariant.id), 1]],
      [one.id]: [[itemOf(salt.variantId), 1]],
    });
    await expectNoDrift(testDb);
  });

  test("a cart gets back what its customer left unpaid in the same store and pool, ready-made packs and packaging included", async () => {
    const [place, away, salt, box, customer] = await Promise.all([
      createLocation(),
      createLocation(),
      createProduct(2),
      createStock(2),
      createSessionCookie(testDb, "customer"),
    ]);
    const [pool, elsewhere] = await Promise.all([
      createPool([place.id]),
      createPool([away.id]),
    ]);
    const [store, neighbour] = await Promise.all([
      openShop(pool.id, false, customer),
      openShop(pool.id, false, customer),
    ]);
    const { data: pack } = await products.post({
      kind: "BUNDLE",
      translations: translated(`coffret ${randomLowerString(8)}`),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(image) }],
      variants: [
        {
          prices: priced(2000),
          names: named("coffret"),
          slots: [
            { quantity: 1, options: [{ variantId: salt.variantId }] },
            { quantity: 1, options: [{ inventoryId: box.id }] },
          ],
        },
      ],
    });
    expectDefined(pack);
    const [packVariant] = pack.variants;
    expectDefined(packVariant);
    await transfer(salt.inventoryId, main.id, place.id, 2);
    await transfer(box.id, main.id, place.id, 2);
    const { error: assembled } = await inventories
      .assembly({ variantId: packVariant.id })
      .post({ quantity: 1, locationId: place.id });
    expect(assembled).toBeNull();

    const fill = ({ cart }: Shop) =>
      cart.patch(
        { items: { add: [{ variantId: packVariant.id, quantity: 2 }] } },
        query,
      );
    const issueIn = async ({ cart }: Shop) => {
      const { data } = await cart.get(query);
      expectDefined(data);
      return data.lines.map(({ issue, available }) => ({ issue, available }));
    };
    await Promise.all([fill(store), fill(neighbour)]);
    const packOrder = {
      items: [{ variantId: packVariant.id, quantity: 2 }],
      shippingAddress,
      locale: LOCALE,
    };
    const { data: left } = await store.order(packOrder);
    expectDefined(left);
    const short = [{ issue: "INSUFFICIENT_STOCK" as const, available: 0 }];
    expect(await issueIn(store)).toEqual([{ issue: null, available: null }]);
    expect(await issueIn(neighbour)).toEqual(short);

    const move = (stockPoolId: string, version: number) =>
      stores({ storeId: store.id }).patch(
        { stockPoolId },
        { headers: { "x-version": version } },
      );
    const relocated = await move(elsewhere.id, store.version);
    expect(relocated.error).toBeNull();
    expectDefined(relocated.data);
    expect(await issueIn(store)).toEqual(short);
    expect((await move(pool.id, relocated.data.version)).error).toBeNull();

    expect((await store.order(packOrder)).status).toBe(201);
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
    expect(bought && (await shipsFrom(bought.order.id))).toEqual([
      [stocked.id, 2],
    ]);
    await expectNoDrift(testDb);
  });

  const opening = (
    sent: Partial<Parameters<typeof stores.post>[0]>,
    handle = `shop-${randomLowerString(10)}`,
  ) => ({
    name: `Shop ${handle}`,
    handle,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency: "EUR" as const,
    ...sent,
  });

  test("a store opens with the locations it sells from, a new one created with it", async () => {
    const [depot, product] = await Promise.all([
      createLocation(),
      createProduct(5),
    ]);
    const name = `Boutique ${randomLowerString(10)}`;
    const { data: store, error } = await stores.post(
      opening({
        locations: [depot.id],
        newLocation: name,
        prices: { shareWith: spiceWorldStoreId },
      }),
    );
    expect(error).toBeNull();
    expectDefined(store);
    const [{ data: pool }, { data: listed }] = await Promise.all([
      pools({ stockPoolId: store.stockPoolId }).get(),
      locations.get(),
    ]);
    const added = listed?.find((location) => location.name === name);
    expectDefined(added);
    expect(added.pools).toEqual([store.stockPoolId]);
    expect(pool).toMatchObject({
      name: store.name,
      locations: [added.id, depot.id],
      stores: [store.id],
    });

    const read = async () =>
      (
        await anyone
          .stores({ storeId: store.id })
          .products({ id: product.id })
          .get({ query: { locale: LOCALE } })
      ).data?.stockState;
    expect(await read()).toBe("out");
    await transfer(product.inventoryId, main.id, added.id, 5);
    expect(await read()).toBe("in");
  });

  test("stores that open on the same locations sell from one pool", async () => {
    const [first, second] = await Promise.all([
      createLocation(),
      createLocation(),
    ]);
    const pool = await createPool([first.id, second.id]);
    const [same, alone] = await Promise.all([
      stores.post(opening({ locations: [first.id, second.id] })),
      stores.post(opening({ locations: [second.id] })),
    ]);
    expect(same.data?.stockPoolId).toBe(pool.id);
    expectDefined(alone.data);
    expect(alone.data.stockPoolId).not.toBe(pool.id);
    const { data: again } = await stores.post(
      opening({ locations: [second.id] }),
    );
    expect(again?.stockPoolId).toBe(alone.data.stockPoolId);
  });

  test("stores opened at once on the same locations share one pool", async () => {
    const depot = await createLocation();
    const opened = await Promise.all(
      Array.from({ length: 4 }, () =>
        stores.post(opening({ locations: [depot.id] })),
      ),
    );
    expect(opened.flatMap(({ error }) => (error ? [error.value] : []))).toEqual(
      [],
    );
    expect(new Set(opened.map(({ data }) => data?.stockPoolId)).size).toBe(1);
  });

  test("a store that cannot open leaves no location and no pool behind", async () => {
    const [taken, open] = await Promise.all([createLocation(), openShop()]);
    const { data: opened } = await stores({ storeId: open.id }).get();
    expectDefined(opened);
    const missing = crypto.randomUUID();
    const name = `Boutique ${randomLowerString(10)}`;
    const handles = Array.from(
      { length: 3 },
      () => `shop-${randomLowerString(10)}`,
    );
    const refused = await Promise.all([
      stores.post(opening({ newLocation: name }, opened.handle)),
      stores.post(
        opening({ newLocation: taken.name, locations: [taken.id] }, handles[0]),
      ),
      stores.post(
        opening({ newLocation: name, locations: [missing] }, handles[1]),
      ),
      stores.post(
        opening(
          { newLocation: name, stockPoolId: opened.stockPoolId },
          handles[2],
        ),
      ),
      stores.post(opening({ locations: [] }, handles[2])),
    ]);
    expect(refused.map(({ error }) => error)).toMatchObject([
      { status: 409, value: { code: "STORE_HANDLE_TAKEN" } },
      { status: 409, value: { code: "LOCATION_NAME_TAKEN" } },
      {
        status: 422,
        value: {
          code: "LOCATION_NOT_FOUND",
          field: "locations",
          ids: [missing],
        },
      },
      { status: 422 },
      { status: 422 },
    ]);
    const [{ data: places }, { data: groups }, { data: listed }] =
      await Promise.all([locations.get(), pools.get(), stores.get()]);
    expect(places?.some((place) => place.name === name)).toBe(false);
    const names = [...handles, opened.handle].map((handle) => `Shop ${handle}`);
    expect(
      groups?.filter((pool) =>
        names.some((leaked) => pool.name.startsWith(leaked)),
      ),
    ).toEqual([]);
    expect(listed?.filter((store) => handles.includes(store.handle))).toEqual(
      [],
    );
  });

  test("a store opens beside a pool that has its name, and never on another organization's location", async () => {
    const { cookie } = await createMember(testDb);
    const { data: foreign } = await treaty(locationRouter, {
      headers: { cookie },
    }).locations.get();
    const [theirs] = foreign ?? [];
    expectDefined(theirs);
    const pool = await createPool([main.id]);
    const { data: store } = await stores.post({
      ...opening({ newLocation: `Boutique ${randomLowerString(10)}` }),
      name: pool.name,
    });
    expectDefined(store);
    const own = pools({ stockPoolId: store.stockPoolId });
    expect((await own.get()).data?.name).toBe(`${pool.name} 2`);

    const { error } = await stores.post(opening({ locations: [theirs.id] }));
    expect(error).toMatchObject({
      status: 422,
      value: { code: "LOCATION_NOT_FOUND", ids: [theirs.id] },
    });
  });

  test("two stores opened at once with one handle: one opens, the other is told why", async () => {
    const { cookie } = await createMember(testDb);
    const theirs = treaty(storeRouter, { headers: { cookie } }).stores;
    const pairs = await Promise.all(
      Array.from({ length: 6 }, (_, index) => {
        const twin = opening({});
        return Promise.all([
          theirs.post({ ...twin, newLocation: `Boutique ${index}` }),
          theirs.post(twin),
        ]);
      }),
    );
    for (const pair of pairs) {
      expect(
        pair.flatMap(({ error }) => (error ? [error.value] : [])),
      ).toMatchObject([{ code: "STORE_HANDLE_TAKEN" }]);
    }
  });

  test("stores that open at once, on a shared location or one pool, never block each other", async () => {
    const { cookie, organizationId } = await createMember(testDb);
    const theirs = merchantTools(testDb, cookie, organizationId);
    const source = await theirs.createStore();
    await theirs.createProduct([{ storeId: source.id, amount: 500 }]);
    const own = { headers: { cookie } };
    const { data: listed } = await treaty(locationRouter, own).locations.get();
    const [shared] = listed ?? [];
    expectDefined(shared);
    const opened = await Promise.all(
      Array.from({ length: 8 }, (_, index) =>
        treaty(storeRouter, own).stores.post(
          opening({
            prices: { copyFrom: source.id },
            ...(index % 2 && {
              locations: [shared.id],
              newLocation: `Boutique ${index}`,
            }),
          }),
        ),
      ),
    );
    expect(opened.flatMap(({ error }) => (error ? [error.value] : []))).toEqual(
      [],
    );
  });

  test("a store, a pool and an edit of a pool on one location, sent at once, never block each other", async () => {
    const { cookie } = await createMember(testDb);
    const own = { headers: { cookie } };
    const theirPools = treaty(stockPoolRouter, own)["stock-pools"];
    const { data: listed } = await theirPools.get();
    const [pool] = listed ?? [];
    expectDefined(pool);
    const sent = await Promise.all(
      Array.from({ length: 3 }, (_, index) => [
        treaty(storeRouter, own).stores.post(
          opening({ locations: pool.locations }),
        ),
        theirPools({ stockPoolId: pool.id }).patch({
          locations: pool.locations,
        }),
        theirPools.post({
          name: `Réserve ${index}`,
          locations: pool.locations,
        }),
      ]).flat(),
    );
    expect(sent.flatMap(({ error }) => (error ? [error.value] : []))).toEqual(
      [],
    );
  });

  test("moves a store to another pool, and keeps a pool its stores still use", async () => {
    const [place, product] = await Promise.all([
      createLocation(),
      createProduct(5),
    ]);
    const pool = await createPool([place.id]);
    const store = await openShop();
    expect(await stateIn(store, product.id)).toBe("in");

    const { data: moved, error } = await stores({ storeId: store.id }).patch(
      {
        stockPoolId: pool.id,
      },
      { headers: { "x-version": store.version } },
    );
    expect(error).toBeNull();
    expectDefined(moved);
    expect(moved.stockPoolId).toBe(pool.id);
    expect(await stateIn(store, product.id)).toBe("out");
    expect(
      (await pools({ stockPoolId: pool.id }).delete()).error,
    ).toMatchObject({ status: 409, value: { code: "STOCK_POOL_IN_USE" } });
    const missing = crypto.randomUUID();
    expect(
      (
        await stores({ storeId: store.id }).patch(
          {
            name: "Renamed in vain",
            stockPoolId: missing,
            products: { add: [missing] },
          },
          { headers: { "x-version": moved.version } },
        )
      ).error,
    ).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            {
              code: "STOCK_POOL_NOT_FOUND",
              field: "stockPoolId",
              ids: [missing],
            },
            { code: "PRODUCT_NOT_FOUND", field: "products", ids: [missing] },
          ],
        },
      },
    });
    expect((await stores({ storeId: store.id }).get()).data).toMatchObject({
      name: moved?.name,
      stockPoolId: pool.id,
    });

    await stores({ storeId: store.id }).patch(
      { stockPoolId: mainPoolId },
      { headers: { "x-version": moved.version } },
    );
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
    const [bought, moved] = await race(
      testDb,
      inventoryTable,
      product.inventoryId,
      () => buy(store, product.variantId, 3),
      () => transfer(product.inventoryId, main.id, place.id, 3),
    );
    const sold = bought.status === 201;
    expect([bought.status, moved.status]).toEqual(
      sold ? [201, 409] : [409, 200],
    );
    expect(await levelsOf(product.inventoryId)).toMatchObject(
      sold
        ? { [main.id]: { onHand: 3, reserved: 3 } }
        : { [place.id]: { onHand: 3, reserved: 0 } },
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

    const [bought, changed] = await race(
      testDb,
      stockPoolTable,
      pool.id,
      () => buy(store, product.variantId, 2),
      () => pools({ stockPoolId: pool.id }).patch({ locations: [other.id] }),
    );
    expect(changed.error).toBeNull();
    expect([201, 409]).toContain(bought.status);
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [stocked.id]: { onHand: 4, reserved: bought.error ? 0 : 2 },
    });
    expect(await stateIn(store, product.id)).toBe("out");
    await expectNoDrift(testDb);
  });

  test("a checkout and a move of its store to another pool leave the stock exact", async () => {
    const [place, product, store] = await Promise.all([
      createLocation(),
      createProduct(4),
      openShop(),
    ]);
    const empty = await createPool([place.id]);

    const [bought, moved] = await race(
      testDb,
      storeTable,
      store.id,
      () => buy(store, product.variantId, 2),
      () =>
        stores({ storeId: store.id }).patch(
          { stockPoolId: empty.id },
          { headers: { "x-version": store.version } },
        ),
    );
    expect(moved.error).toBeNull();
    expect([201, 409]).toContain(bought.status);
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [main.id]: { onHand: 4, reserved: bought.error ? 0 : 2 },
      [place.id]: { onHand: 0, reserved: 0 },
    });
    expect(await stateIn(store, product.id)).toBe("out");
    await expectNoDrift(testDb);
  });

  test("a location's delete and a transfer into it never leave stock without a location", async () => {
    const [spare, product] = await Promise.all([
      createLocation(),
      createProduct(5),
    ]);
    const [moved, deleted] = await race(
      testDb,
      locationTable,
      spare.id,
      () => transfer(product.inventoryId, main.id, spare.id, 2),
      () => locations({ locationId: spare.id }).delete(),
    );
    if (moved.error) {
      expect(deleted.error).toBeNull();
      expect(moved.error).toMatchObject({
        status: 422,
        value: { code: "LOCATION_NOT_FOUND", ids: [spare.id] },
      });
    } else {
      expect(deleted.error).toMatchObject({
        status: 409,
        value: { code: "LOCATION_HOLDS_STOCK" },
      });
    }
    const levels = await levelsOf(product.inventoryId);
    expect(levels[main.id]).toEqual({
      onHand: moved.error ? 5 : 3,
      reserved: 0,
    });
    expect(levels[spare.id]).toEqual(
      moved.error ? undefined : { onHand: 2, reserved: 0 },
    );
    await expectNoDrift(testDb);
  });

  test("a location's delete and a pool that takes it never leave a pool pointing nowhere", async () => {
    const [kept, spare] = await Promise.all([
      createLocation(),
      createLocation(),
    ]);
    const pool = await createPool([kept.id]);
    const [deleted, edited] = await race(
      testDb,
      locationTable,
      spare.id,
      () => locations({ locationId: spare.id }).delete(),
      () =>
        pools({ stockPoolId: pool.id }).patch({
          locations: [kept.id, spare.id],
        }),
    );
    expect(deleted.error).toBeNull();
    if (edited.error) {
      expect(edited.error).toMatchObject({
        status: 422,
        value: { code: "LOCATION_NOT_FOUND", ids: [spare.id] },
      });
    }
    expect(
      (await pools({ stockPoolId: pool.id }).get()).data?.locations,
    ).toEqual([kept.id]);
    await expectNoDrift(testDb);
  });

  test("ships and refunds a split line at the locations that reserved it", async () => {
    const [first, second, product] = await Promise.all([
      createLocation(),
      createLocation(),
      createProduct(8),
    ]);
    const pool = await createPool([first.id, second.id]);
    const store = await openShop(pool.id);
    await transfer(product.inventoryId, main.id, first.id, 4);
    await transfer(product.inventoryId, main.id, second.id, 4);
    const paid = async (quantity: number) => {
      const { data, error } = await buy(store, product.variantId, quantity);
      expect(error).toBeNull();
      expectDefined(data);
      await payOrder(data.order);
      return data.order.id;
    };
    const held = async () => {
      const levels = await levelsOf(product.inventoryId);
      return [levels[first.id], levels[second.id]];
    };

    const split = await paid(5);
    expect(await shipsFrom(split)).toEqual(
      [
        [first.id, 4],
        [second.id, 1],
      ].toSorted(),
    );
    expect(await held()).toEqual([
      { onHand: 4, reserved: 4 },
      { onHand: 4, reserved: 1 },
    ]);
    const { data: order } = await admin.orders({ id: split }).get();
    const parcel = order?.fulfillments.find(
      ({ location }) => location?.id === first.id,
    );
    expectDefined(parcel);
    expect(
      (
        await admin
          .orders({ id: split })
          .fulfillments({ fulfillmentId: parcel.id })
          .patch({
            status: "PREPARED",
          })
      ).error,
    ).toBeNull();
    expect(await held()).toEqual([
      { onHand: 0, reserved: 0 },
      { onHand: 4, reserved: 1 },
    ]);
    expect(
      (await locations({ locationId: first.id }).delete()).error,
    ).toMatchObject({ status: 409, value: { code: "LOCATION_IN_USE" } });
    expect((await setStatus(split, "REFUNDED")).error).toBeNull();
    expect(await held()).toEqual([
      { onHand: 4, reserved: 0 },
      { onHand: 4, reserved: 0 },
    ]);

    const whole = await paid(3);
    expect(await shipsFrom(whole)).toEqual([[first.id, 3]]);
    expect(await held()).toEqual([
      { onHand: 4, reserved: 3 },
      { onHand: 4, reserved: 0 },
    ]);
    expect((await setStatus(whole, "REFUNDED")).error).toBeNull();
    expect(await held()).toEqual([
      { onHand: 4, reserved: 0 },
      { onHand: 4, reserved: 0 },
    ]);
    await expectNoDrift(testDb);
  });

  test("a product's quantities go to the location its request names", async () => {
    const place = await createLocation();
    const product = await createProduct(10, 0, place.id);
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [main.id]: { onHand: 0, reserved: 0 },
      [place.id]: { onHand: 10, reserved: 0 },
    });
    const adjust = async (by: number, locationId?: string) => {
      const { data: current } = await products({ id: product.id }).get(query);
      expectDefined(current);
      return await products({ id: product.id }).patch(
        {
          inventories: { update: [{ id: product.inventoryId, adjust: by }] },
          ...(locationId && { locationId }),
        },
        { headers: { "x-version": current.version } },
      );
    };
    expect((await adjust(-4)).error).toMatchObject({
      status: 409,
      value: { code: "INSUFFICIENT_STOCK" },
    });
    expect((await adjust(-4, place.id)).error).toBeNull();
    expect((await adjust(2)).error).toBeNull();
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [main.id]: { onHand: 2, reserved: 0 },
      [place.id]: { onHand: 6, reserved: 0 },
    });

    const missing = crypto.randomUUID();
    expect((await adjust(1, missing)).error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            { field: "locationId", code: "LOCATION_NOT_FOUND", ids: [missing] },
          ],
        },
      },
    });
    const category = await createTestCategory({ testDb });
    const { error } = await products.post({
      translations: translated(`poivre ${randomLowerString(8)}`),
      status: "PUBLISHED",
      categoryId: category.id,
      locationId: missing,
      images: [{ position: 0, file: file(image) }],
      ...ownStock([
        {
          prices: priced(500),
          inventory: { quantity: 1, lowStockAt: 0 },
          attributeValueIds: [],
        },
      ]),
    });
    expect(error).toMatchObject({
      status: 422,
      value: { code: "LOCATION_NOT_FOUND", ids: [missing] },
    });
    await expectNoDrift(testDb);
  });

  test("purges the shop lists when a pool's stock turns low while the total does not", async () => {
    const [place, product] = await Promise.all([
      createLocation(),
      createProduct(10, 3),
    ]);
    const pool = await createPool([place.id]);
    const local = await openShop(pool.id);
    await transfer(product.inventoryId, main.id, place.id, 5);
    expect(await stateIn(local, product.id)).toBe("in");

    const { stale } = await recordPurges(() =>
      transfer(product.inventoryId, place.id, main.id, 2),
    );
    expect(await stateIn(local, product.id)).toBe("low");
    expect(stale).toEqual(
      [
        `org:${testDb.shopOrganizationId}:products`,
        `product:${product.id}`,
      ].toSorted(),
    );
    const quiet = await recordPurges(() =>
      transfer(product.inventoryId, place.id, main.id, 1),
    );
    expect(quiet.stale).toEqual([]);
  });

  test("purges the shop lists when one variant sells out while its product stays low", async () => {
    const category = await createTestCategory({ testDb, attributeCount: 1 });
    const values = category.attributes[0]?.values ?? [];
    const { data, error } = await products.post({
      translations: translated(`poivre ${randomLowerString(8)}`),
      status: "PUBLISHED",
      categoryId: category.id,
      images: [{ position: 0, file: file(image) }],
      ...ownStock([
        {
          prices: priced(500),
          inventory: { quantity: 10, lowStockAt: 0 },
          attributeValueIds: [values[0]?.id ?? ""],
        },
        {
          prices: priced(500),
          inventory: { quantity: 2, lowStockAt: 5 },
          attributeValueIds: [values[1]?.id ?? ""],
        },
      ]),
    });
    expect(error).toBeNull();
    expectSingle(data);
    const full = data.inventories.find(({ lowStockAt }) => lowStockAt === 0);
    expectDefined(full);

    const { stale } = await recordPurges(() =>
      inventories({ id: full.id }).patch({ adjust: -10 }),
    );
    expect(stale).toEqual(
      [
        `org:${testDb.shopOrganizationId}:products`,
        `product:${data.id}`,
      ].toSorted(),
    );
  });

  test("purges the shop lists when a threshold turns low the only variant a store prices, while its product stays low", async () => {
    const [category, pro] = await Promise.all([
      createTestCategory({ testDb, attributeCount: 1 }),
      openShop(undefined, true),
    ]);
    const values = category.attributes[0]?.values ?? [];
    const { data, error } = await products.post({
      translations: translated(`poivre ${randomLowerString(8)}`),
      status: "PUBLISHED",
      categoryId: category.id,
      images: [{ position: 0, file: file(image) }],
      ...ownStock([
        {
          prices: [...priced(500), { storeId: pro.id, amount: 400 }],
          inventory: { quantity: 10, lowStockAt: 0 },
          attributeValueIds: [values[0]?.id ?? ""],
        },
        {
          prices: priced(500),
          inventory: { quantity: 2, lowStockAt: 5 },
          attributeValueIds: [values[1]?.id ?? ""],
        },
      ]),
    });
    expect(error).toBeNull();
    expectSingle(data);
    const sold = data.inventories.find(({ lowStockAt }) => lowStockAt === 0);
    expectDefined(sold);
    expect(await stateIn(pro, data.id)).toBe("in");
    const listing = async () =>
      (await products({ id: data.id }).get(query)).data?.stockState;
    expect(await listing()).toBe("low");

    const { stale } = await recordPurges(() =>
      inventories({ id: sold.id }).patch({ lowStockAt: 10 }),
    );
    expect(await stateIn(pro, data.id)).toBe("low");
    expect(await listing()).toBe("low");
    expect(stale).toEqual(
      [
        `org:${testDb.shopOrganizationId}:products`,
        `product:${data.id}`,
      ].toSorted(),
    );
  });

  test("caps an organization at its location and pool limits", async () => {
    const { cookie } = await createMember(testDb);
    const own = { headers: { cookie } };
    const theirs = treaty(locationRouter, own).locations;
    const theirPools = treaty(stockPoolRouter, own)["stock-pools"];
    const { data: listed } = await theirs.get();
    const [first] = listed ?? [];
    expectDefined(first);

    const places = await Promise.all(
      Array.from({ length: MAX_LOCATIONS + 1 }, (_, index) =>
        theirs.post({ name: `Dépôt ${index}` }),
      ),
    );
    expect(places.filter(({ error }) => !error)).toHaveLength(
      MAX_LOCATIONS - 1,
    );
    expect(
      places.flatMap(({ error }) => (error ? [error.value] : [])),
    ).toMatchObject([{ code: "LOCATION_LIMIT" }, { code: "LOCATION_LIMIT" }]);

    const groups = await Promise.all(
      Array.from({ length: MAX_LOCATIONS + 1 }, (_, index) =>
        theirPools.post({ name: `Groupe ${index}`, locations: [first.id] }),
      ),
    );
    expect(groups.filter(({ error }) => !error)).toHaveLength(
      MAX_LOCATIONS - 1,
    );
    expect(
      groups.flatMap(({ error }) => (error ? [error.value] : [])),
    ).toMatchObject([
      { code: "STOCK_POOL_LIMIT" },
      { code: "STOCK_POOL_LIMIT" },
    ]);
  });
});
