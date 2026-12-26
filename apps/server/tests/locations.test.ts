import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import type * as InventoryModel from "@rechop/server/modules/inventories/model";
import { locationRouter } from "@rechop/server/modules/locations";
import { MAX_LOCATIONS } from "@rechop/server/modules/locations/constants";
import type * as LocationModel from "@rechop/server/modules/locations/model";
import { ordersRouter } from "@rechop/server/modules/orders";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import { and, asc, eq, sql } from "drizzle-orm";

import {
  fulfillmentTable,
  inventoryTable,
  locationTable,
  orderItemInventoryTable,
  orderItemTable,
  shelfTable,
  stockPoolLocationTable,
  stockPoolTable,
  storeTable,
} from "../drizzle/schema";
import { priced, spiceWorldStoreId, testDb } from "./setup";
import {
  createMember,
  createSessionCookie,
  createTestCategory,
  delivery,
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
  shopperAt,
  translated,
  waitFor,
} from "./utils/helper";
import { merchantTools } from "./utils/merchant";
import { recordPurges } from "./utils/storefront";
import { serveDomains, setPlan } from "./utils/stores";

await mockUtapi();
const image = `${import.meta.dir}/public/cumin.webp`;
const query = { query: { locale: LOCALE } };
const member = { headers: { cookie: await createSessionCookie(testDb) } };
const { products } = treaty(productsRouter, member);
const { stores } = treaty(storeRouter, member);
const { inventories } = treaty(inventoryRouter, member);
const { locations } = treaty(locationRouter, member);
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

const createLocation = async () => {
  const { data, error } = await locations.post({
    name: `Dépôt ${randomLowerString(10)}`,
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
  locationIds?: string[],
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
    ...(locationIds && { locations: locationIds }),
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
    locations: store.locations,
    shop: anyone.stores({ storeId: store.id }),
    newcomer,
    ...(await shopperAt(headers, store.id)),
  };
};

type Shop = Awaited<ReturnType<typeof openShop>>;

const sellFrom = async (storeId: string, locationIds: string[]) => {
  const { data } = await stores({ storeId }).get();
  expectDefined(data);
  return await stores({ storeId }).patch(
    { locations: locationIds },
    { headers: { "x-version": data.version } },
  );
};

const sellBy = (
  { id, version }: { id: string; version: number },
  body: LocationModel.patchBody,
) =>
  locations({ locationId: id }).patch(body, {
    headers: { "x-version": version },
  });

const listOf = async ({ id }: { id: string }) => {
  const { data } = await stores({ storeId: id }).get();
  expectDefined(data);
  return { locations: data.locations, version: data.version };
};

const poolOf = async (storeId: string) => {
  const [store] = await testDb.db
    .select({ id: storeTable.stockPoolId })
    .from(storeTable)
    .where(eq(storeTable.id, storeId));
  expectDefined(store);
  return store.id;
};

const shelfOf = async (storeId: string) => {
  const [shelf] = await testDb.db
    .select({
      ready: shelfTable.ready,
      stockPoolId: shelfTable.stockPoolId,
      written: sql<string>`${shelfTable}.xmin::text`,
    })
    .from(shelfTable)
    .innerJoin(
      storeTable,
      and(
        eq(storeTable.stockPoolId, shelfTable.stockPoolId),
        eq(storeTable.priceListId, shelfTable.priceListId),
      ),
    )
    .where(eq(storeTable.id, storeId));
  expectDefined(shelf);
  return shelf;
};

const poolLists = async (organizationId: string) => {
  const rows = await testDb.db
    .select({
      id: stockPoolTable.id,
      locationId: stockPoolLocationTable.locationId,
    })
    .from(stockPoolTable)
    .leftJoin(
      stockPoolLocationTable,
      eq(stockPoolLocationTable.stockPoolId, stockPoolTable.id),
    )
    .where(eq(stockPoolTable.organizationId, organizationId))
    .orderBy(asc(stockPoolLocationTable.priority));
  return Object.values(Object.groupBy(rows, ({ id }) => id))
    .map((pool = []) => pool.map(({ locationId }) => locationId))
    .toSorted((one, two) => one.length - two.length);
};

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
  return await order({ items, delivery, locale: LOCALE });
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

describe.concurrent("Stock locations", () => {
  test("an organization starts with one location, and a store always keeps one", async () => {
    const { cookie, organizationId } = await createMember(testDb);
    const own = { headers: { cookie } };
    const theirs = treaty(locationRouter, own).locations;

    const { data: listed } = await theirs.get();
    expect(listed).toMatchObject([
      { name: "Principal", stores: [], holdsStock: false },
    ]);
    const [first] = listed ?? [];
    expectDefined(first);
    expect(await poolLists(organizationId)).toEqual([]);
    expect(
      (await theirs({ locationId: first.id }).delete()).error,
    ).toMatchObject({ status: 409, value: { code: "LAST_LOCATION" } });

    const { data: second } = await theirs.post({ name: "Lyon" });
    expectDefined(second);
    const { data: store } = await treaty(storeRouter, own).stores.post(
      opening({}),
    );
    expectDefined(store);
    expect(store.locations).toEqual([first.id]);
    expect(
      (await theirs({ locationId: first.id }).delete()).error,
    ).toMatchObject({ status: 409, value: { code: "LAST_STORE_LOCATION" } });

    const theirStore = treaty(storeRouter, own).stores({ storeId: store.id });
    const { data: both, error } = await theirStore.patch(
      { locations: [second.id, first.id] },
      { headers: { "x-version": store.version } },
    );
    expect(error).toBeNull();
    expect(both?.locations).toEqual([second.id, first.id]);
    expect((await theirs.get()).data).toMatchObject([
      { id: first.id, stores: [store.id] },
      { id: second.id, stores: [store.id] },
    ]);
    expect((await theirs({ locationId: first.id }).delete()).error).toBeNull();
    expect((await theirStore.get()).data?.locations).toEqual([second.id]);
    await waitFor(async () => {
      expect(await poolLists(organizationId)).toEqual([[second.id]]);
    });
  });

  test("keeps the locations of another organization out of reach", async () => {
    const { cookie } = await createMember(testDb);
    const own = { headers: { cookie } };
    const theirs = treaty(locationRouter, own).locations;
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
      (
        await treaty(storeRouter, own).stores.post(
          opening({ locations: [place.id] }),
        )
      ).error,
    ).toMatchObject({
      status: 422,
      value: { code: "LOCATION_NOT_FOUND", ids: [place.id] },
    });

    const { data: foreign } = await theirs.get();
    const [theirPlace] = foreign ?? [];
    expectDefined(theirPlace);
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
      (
        await stores({ storeId: store.id }).patch(
          { locations: [main.id, theirPlace.id] },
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
              code: "LOCATION_NOT_FOUND",
              field: "locations",
              ids: [theirPlace.id],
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
    expect(place).toMatchObject({ stores: [], holdsStock: false });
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
    const store = await openShop([first.id, second.id]);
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
    const { inventoryId, variantId } = await createProduct(10, 0, lyon.id);
    await inventories({ id: inventoryId }).patch({ adjust: 5 });
    const shop = await openShop([lyon.id]);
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

  test("a store sells only the stock of its own locations", async () => {
    const [place, product] = await Promise.all([
      createLocation(),
      createProduct(10, 3),
    ]);
    const [central, local] = await Promise.all([
      openShop(),
      openShop([place.id]),
    ]);
    expect(central.locations).toEqual([main.id]);
    expect(local.locations).toEqual([place.id]);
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
    const store = await openShop([first.id, second.id]);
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
    const store = await openShop([first.id, second.id]);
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

  test("an order no location holds leaves from the one with the most whole lines, then the store's first", async () => {
    const [first, second, third, salt, pepper, cumin] = await Promise.all([
      createLocation(),
      createLocation(),
      createLocation(),
      createProduct(),
      createProduct(),
      createProduct(),
    ]);
    const store = await openShop([first.id, second.id, third.id]);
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

  test("a later location that covers more whole lines goes before the store's first", async () => {
    const [first, second, salt, pepper, cumin] = await Promise.all([
      createLocation(),
      createLocation(),
      createProduct(),
      createProduct(),
      createProduct(),
    ]);
    const store = await openShop([first.id, second.id]);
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
    const store = await openShop([first.id, second.id, third.id]);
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
    const store = await openShop([first.id, second.id]);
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

  test("a split line keeps each unit whole, and cuts one only when the store leaves no other way", async () => {
    const [first, second] = await Promise.all([
      createLocation(),
      createLocation(),
    ]);
    const store = await openShop([first.id, second.id]);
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
    const store = await openShop([first.id, second.id]);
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
    await transfer(salt.inventoryId, main.id, both.id, 1);
    await transfer(salt.inventoryId, main.id, one.id, 1);
    await transfer(pepper.inventoryId, main.id, both.id, 1);
    const { data: placed } = await buyAll(await openShop([both.id, one.id]), [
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

  test("a cart gets back what its customer left unpaid in the same store, ready-made packs and packaging included", async () => {
    const [place, away, salt, box, customer] = await Promise.all([
      createLocation(),
      createLocation(),
      createProduct(2),
      createStock(2),
      createSessionCookie(testDb, "customer"),
    ]);
    const [store, neighbour] = await Promise.all([
      openShop([place.id], false, customer),
      openShop([place.id], false, customer),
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
      delivery,
      locale: LOCALE,
    };
    const { data: left } = await store.order(packOrder);
    expectDefined(left);
    const short = [{ issue: "INSUFFICIENT_STOCK" as const, available: 0 }];
    expect(await issueIn(store)).toEqual([{ issue: null, available: null }]);
    expect(await issueIn(neighbour)).toEqual(short);

    expect((await sellFrom(store.id, [away.id])).error).toBeNull();
    expect(await issueIn(store)).toEqual(short);
    expect((await sellFrom(store.id, [place.id])).error).toBeNull();

    expect((await store.order(packOrder)).status).toBe(201);
    await expectNoDrift(testDb);
  });

  test("a pack is in stock where the store's locations hold what it takes", async () => {
    const [place, salt, pepper] = await Promise.all([
      createLocation(),
      createProduct(10),
      createProduct(10),
    ]);
    const [central, local] = await Promise.all([
      openShop(),
      openShop([place.id]),
    ]);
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

  test("changing the locations of a store changes what it sells, and nothing for the stores beside it", async () => {
    const [stocked, empty, product] = await Promise.all([
      createLocation(),
      createLocation(),
      createProduct(5),
    ]);
    const [store, beside] = await Promise.all([
      openShop([stocked.id]),
      openShop([stocked.id]),
    ]);
    expect(await poolOf(store.id)).toBe(await poolOf(beside.id));
    await transfer(product.inventoryId, main.id, stocked.id, 5);
    expect(await stateIn(store, product.id)).toBe("in");
    const placeOf = async (locationId: string) =>
      (await locations({ locationId }).get()).data;
    expect(await placeOf(stocked.id)).toMatchObject({ holdsStock: true });
    expect((await placeOf(stocked.id))?.stores.toSorted()).toEqual(
      [store.id, beside.id].toSorted(),
    );

    const { data: moved, error } = await sellFrom(store.id, [empty.id]);
    expect(error).toBeNull();
    expect(moved?.locations).toEqual([empty.id]);
    expect(await placeOf(empty.id)).toMatchObject({
      holdsStock: false,
      stores: [store.id],
    });
    expect(await stateIn(store, product.id)).toBe("out");
    expect(await stateIn(beside, product.id)).toBe("in");
    expect((await buy(store, product.variantId, 1)).error).toMatchObject({
      status: 409,
      value: { code: "INSUFFICIENT_STOCK" },
    });

    const { data: both } = await sellFrom(store.id, [empty.id, stocked.id]);
    expectDefined(both);
    expect(both.locations).toEqual([empty.id, stocked.id]);
    expect(await stateIn(store, product.id)).toBe("in");
    const { data: same } = await sellFrom(store.id, [empty.id, stocked.id]);
    expect(same).toMatchObject({
      version: both.version,
      updatedAt: both.updatedAt,
    });

    const missing = crypto.randomUUID();
    expect(
      (await sellFrom(store.id, [stocked.id, missing])).error,
    ).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            { code: "LOCATION_NOT_FOUND", field: "locations", ids: [missing] },
          ],
        },
      },
    });
    expect((await sellFrom(store.id, [])).status).toBe(422);
    expect((await stores({ storeId: store.id }).get()).data).toMatchObject({
      locations: [empty.id, stocked.id],
      version: both.version,
    });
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

  test("a location adds and removes the stores that sell from it, with its other fields, and leaves the others alone", async () => {
    const [stocked, place, product] = await Promise.all([
      createLocation(),
      createLocation(),
      createProduct(5),
    ]);
    const store = await openShop([stocked.id]);
    const beside = await openShop([stocked.id]);
    await transfer(product.inventoryId, main.id, place.id, 5);
    expect(await stateIn(store, product.id)).toBe("out");

    const name = `Boutique ${randomLowerString(10)}`;
    const sent = await recordPurges(() =>
      sellBy(place, { name, stores: { add: [store.id] } }),
    );
    expect(sent.result.error).toBeNull();
    const { data: sold } = sent.result;
    expectDefined(sold);
    expect(sold).toMatchObject({
      name,
      stores: [store.id],
      version: place.version + 1,
    });
    expect(sent.stale).toContain(`store:${store.id}`);
    expect(sent.stale).not.toContain(`store:${beside.id}`);
    expect(await listOf(store)).toEqual({
      locations: [stocked.id, place.id],
      version: store.version + 1,
    });
    expect(await listOf(beside)).toEqual({
      locations: [stocked.id],
      version: beside.version,
    });
    expect(await stateIn(store, product.id)).toBe("in");
    expect(await stateIn(beside, product.id)).toBe("out");
    const { data: bought } = await buy(store, product.variantId, 1);
    expect(bought && (await shipsFrom(bought.order.id))).toEqual([
      [place.id, 1],
    ]);

    const { data: same } = await sellBy(sold, {
      stores: { add: [store.id], remove: [beside.id] },
    });
    expect(same).toMatchObject({ stores: [store.id], version: sold.version });
    expect((await listOf(store)).version).toBe(store.version + 1);

    await waitFor(async () => {
      expect((await shelfOf(store.id)).ready).toBe(true);
    });
    const filled = await shelfOf(store.id);
    const { data: swapped, error } = await sellBy(sold, {
      stores: { add: [beside.id], remove: [store.id] },
    });
    expect(error).toBeNull();
    expect(await shelfOf(beside.id)).toEqual(filled);
    expect(swapped?.stores).toEqual([beside.id]);
    expect((await listOf(store)).locations).toEqual([stocked.id]);
    expect((await listOf(beside)).locations).toEqual([stocked.id, place.id]);
    expect(await stateIn(store, product.id)).toBe("out");
    expect(await stateIn(beside, product.id)).toBe("in");
    await expectNoDrift(testDb);
  });

  test("a location refused its stores says which and saves nothing", async () => {
    const { cookie } = await createMember(testDb);
    const { data: foreign } = await treaty(storeRouter, {
      headers: { cookie },
    }).stores.post(opening({}));
    expectDefined(foreign);
    const place = await createLocation();
    const [alone, both] = await Promise.all([
      openShop([place.id]),
      openShop([place.id, main.id]),
    ]);
    const name = `Vain ${randomLowerString(10)}`;
    const { data: listed } = await stores({ storeId: alone.id }).get();
    const refused = await sellBy(place, {
      name,
      stores: { remove: [alone.id, both.id] },
    });
    expect(refused.error).toMatchObject({
      status: 409,
      value: { code: "LAST_STORE_LOCATION", stores: [listed?.name] },
    });
    const missing = crypto.randomUUID();
    const unknown = await sellBy(place, {
      name,
      stores: { add: [foreign.id], remove: [missing, alone.id] },
    });
    expect(unknown.error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            { code: "STORE_NOT_FOUND", field: "stores.add", ids: [foreign.id] },
            { code: "STORE_NOT_FOUND", field: "stores.remove", ids: [missing] },
          ],
        },
      },
    });
    expect(
      (await locations({ locationId: place.id }).get()).data,
    ).toMatchObject({ name: place.name, version: place.version });
    expect((await listOf(alone)).locations).toEqual([place.id]);
    expect(await listOf(both)).toEqual({
      locations: [place.id, main.id],
      version: both.version,
    });
  });

  test("a location that takes a store and one that is deleted from it never block each other", async () => {
    const [kept, spare, joined] = await Promise.all([
      createLocation(),
      createLocation(),
      createLocation(),
    ]);
    const store = await openShop([kept.id, spare.id]);
    const [deleted, edited] = await race(
      testDb,
      locationTable,
      spare.id,
      () => locations({ locationId: spare.id }).delete(),
      () => sellBy(joined, { stores: { add: [store.id] } }),
    );
    expect([deleted.error, edited.error]).toEqual([null, null]);
    expect((await listOf(store)).locations).toEqual([kept.id, joined.id]);
    await expectNoDrift(testDb);
  });

  test("locations and stores that change the same links at once never block each other", async () => {
    const { cookie, organizationId } = await createMember(testDb);
    await setPlan(testDb, organizationId, "MAX");
    const own = { headers: { cookie } };
    const theirs = treaty(storeRouter, own).stores;
    const places = treaty(locationRouter, own).locations;
    const { data: listed } = await places.get();
    const [first] = listed ?? [];
    expectDefined(first);
    const others = await Promise.all(
      ["Lyon", "Metz", "Nice"].map(async (name) => {
        const { data } = await places.post({ name });
        expectDefined(data);
        return data;
      }),
    );
    const open = await Promise.all(
      Array.from({ length: 4 }, () => theirs.post(opening({}))),
    );
    const shops = open.map(({ data }) => {
      expectDefined(data);
      return data;
    });
    const sent = await Promise.all([
      ...others.map((place, index) =>
        places({ locationId: place.id }).patch(
          {
            stores: {
              add: shops.map(({ id }) => id).toSorted(() => index - 1),
            },
          },
          { headers: { "x-version": place.version } },
        ),
      ),
      theirs.post(opening({ locations: [first.id] })),
    ]);
    expect(sent.flatMap(({ error }) => (error ? [error.value] : []))).toEqual(
      [],
    );
    const { data: all } = await theirs.get();
    const ids = [first, ...others].map(({ id }) => id).toSorted();
    for (const { id } of shops) {
      const now = all?.find((store) => store.id === id)?.locations ?? [];
      expect(now[0]).toBe(first.id);
      expect(now.toSorted()).toEqual(ids);
    }
    await waitFor(async () => {
      expect(await poolLists(organizationId)).toHaveLength(2);
    });
  });

  test("the order of a store's locations decides where a line leaves from", async () => {
    const [first, second, product] = await Promise.all([
      createLocation(),
      createLocation(),
      createProduct(4),
    ]);
    const store = await openShop([first.id, second.id]);
    await transfer(product.inventoryId, main.id, first.id, 2);
    await transfer(product.inventoryId, main.id, second.id, 2);
    const leavesFrom = async () => {
      const { data } = await buy(store, product.variantId, 1);
      expectDefined(data);
      return await shipsFrom(data.order.id);
    };
    expect(await leavesFrom()).toEqual([[first.id, 1]]);
    const { data: swapped } = await sellFrom(store.id, [second.id, first.id]);
    expect(swapped?.locations).toEqual([second.id, first.id]);
    expect(await leavesFrom()).toEqual([[second.id, 1]]);
    await expectNoDrift(testDb);
  });

  test("an order placed before its store changes locations still ships from where it was reserved", async () => {
    const [before, after, product] = await Promise.all([
      createLocation(),
      createLocation(),
      createProduct(3),
    ]);
    const store = await openShop([before.id]);
    await transfer(product.inventoryId, main.id, before.id, 3);
    const { data: placed } = await buy(store, product.variantId, 2);
    expectDefined(placed);
    expect((await sellFrom(store.id, [after.id])).error).toBeNull();
    expect(await shipsFrom(placed.order.id)).toEqual([[before.id, 2]]);
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [before.id]: { onHand: 3, reserved: 2 },
    });
    expect((await setStatus(placed.order.id, "CANCELLED")).error).toBeNull();
    expect(await levelsOf(product.inventoryId)).toMatchObject({
      [before.id]: { onHand: 3, reserved: 0 },
    });
    await expectNoDrift(testDb);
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
    const { data: listed } = await locations.get();
    const added = listed?.find((location) => location.name === name);
    expectDefined(added);
    expect(added.stores).toEqual([store.id]);
    expect(store.locations).toEqual([added.id, depot.id]);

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

  test("stores on the same ordered locations share one pool, and one that leaves takes its unused pool with it", async () => {
    const { cookie, organizationId } = await createMember(testDb);
    await setPlan(testDb, organizationId, "MAX");
    const own = { headers: { cookie } };
    const theirs = treaty(storeRouter, own).stores;
    const { data: listed } = await treaty(locationRouter, own).locations.get();
    const { data: second } = await treaty(locationRouter, own).locations.post({
      name: "Lyon",
    });
    const [first] = listed ?? [];
    expectDefined(first);
    expectDefined(second);
    const pair = [first.id, second.id];
    const [one, two] = [
      (await theirs.post(opening({ locations: pair }))).data,
      (await theirs.post(opening({ locations: pair }))).data,
    ];
    expectDefined(one);
    expectDefined(two);
    expect(await poolOf(one.id)).toBe(await poolOf(two.id));
    const shared = await poolOf(one.id);

    const { data: moved } = await theirs({ storeId: one.id }).patch(
      { locations: pair.toReversed() },
      { headers: { "x-version": one.version } },
    );
    expectDefined(moved);
    expect(moved.locations).toEqual(pair.toReversed());
    expect(await poolOf(two.id)).toBe(shared);
    expect(await poolLists(organizationId)).toHaveLength(2);

    const { error } = await theirs({ storeId: one.id }).patch(
      { locations: pair },
      { headers: { "x-version": moved.version } },
    );
    expect(error).toBeNull();
    expect(await poolOf(one.id)).toBe(shared);
    await waitFor(async () => {
      expect(await poolLists(organizationId)).toEqual([pair]);
    });
  });

  test("a store that changes its locations and its prices at once leaves no pool behind", async () => {
    const { cookie, organizationId } = await createMember(testDb);
    const { createStore, stores: theirs } = merchantTools(
      testDb,
      cookie,
      organizationId,
    );
    const store = await createStore();
    const { data: second } = await treaty(locationRouter, {
      headers: { cookie },
    }).locations.post({ name: "Lyon" });
    expectDefined(second);

    const { data: moved, error } = await theirs({ storeId: store.id }).patch(
      { locations: [second.id], prices: {} },
      { headers: { "x-version": store.version } },
    );
    expect(error).toBeNull();
    expect(moved?.locations).toEqual([second.id]);
    await waitFor(async () => {
      expect(await poolLists(organizationId)).toEqual([[second.id]]);
    });
  });

  test("a change of locations refused for its prices creates no pool", async () => {
    const { cookie, organizationId } = await createMember(testDb);
    const {
      createProduct: sell,
      createStore,
      stores: theirs,
    } = merchantTools(testDb, cookie, organizationId);
    const store = await createStore();
    await sell([{ storeId: store.id, amount: 400 }]);
    const { data: second } = await treaty(locationRouter, {
      headers: { cookie },
    }).locations.post({ name: "Lyon" });
    expectDefined(second);

    const { error } = await theirs({ storeId: store.id }).patch(
      { locations: [second.id], prices: {} },
      { headers: { "x-version": store.version } },
    );
    expect(error).toMatchObject({
      status: 409,
      value: { code: "STORE_PRICES_SELL_PUBLISHED" },
    });
    expect(await poolLists(organizationId)).toEqual([store.locations]);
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
    expect(
      new Set(
        await Promise.all(opened.map(({ data }) => poolOf(data?.id ?? ""))),
      ).size,
    ).toBe(1);
  });

  test("a store that cannot open leaves no location behind", async () => {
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
    ]);
    const [{ data: places }, { data: listed }] = await Promise.all([
      locations.get(),
      stores.get(),
    ]);
    expect(places?.some((place) => place.name === name)).toBe(false);
    expect(listed?.filter((store) => handles.includes(store.handle))).toEqual(
      [],
    );
  });

  test("two stores opened at once with one handle: one opens, the other is told why", async () => {
    const { cookie, organizationId } = await createMember(testDb);
    await setPlan(testDb, organizationId, "MAX");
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

  test("stores that open at once, on shared or separate locations, never block each other", async () => {
    const { cookie, organizationId } = await createMember(testDb);
    await setPlan(testDb, organizationId, "MAX");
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

  test("stores that open, and stores that swap their locations, sent at once, never block each other", async () => {
    const { cookie, organizationId } = await createMember(testDb);
    await setPlan(testDb, organizationId, "MAX");
    const own = { headers: { cookie } };
    const theirs = treaty(storeRouter, own).stores;
    const { data: listed } = await treaty(locationRouter, own).locations.get();
    const { data: second } = await treaty(locationRouter, own).locations.post({
      name: "Lyon",
    });
    const [first] = listed ?? [];
    expectDefined(first);
    expectDefined(second);
    const [ab, ba] = [
      [first.id, second.id],
      [second.id, first.id],
    ];
    const open = await Promise.all(
      Array.from({ length: 4 }, (_, index) =>
        theirs.post(opening({ locations: index % 2 ? ab : ba })),
      ),
    );
    const sent = await Promise.all(
      open.flatMap(({ data }, index) => [
        theirs({ storeId: data?.id ?? "" }).patch(
          { locations: index % 2 ? ba : ab },
          { headers: { "x-version": data?.version ?? 0 } },
        ),
        theirs.post(opening({ locations: index % 2 ? ab : ba })),
      ]),
    );
    expect(sent.flatMap(({ error }) => (error ? [error.value] : []))).toEqual(
      [],
    );
    const { data: all } = await theirs.get();
    const used = new Set(
      await Promise.all((all ?? []).map(({ id }) => poolOf(id))),
    );
    expect(used.size).toBe(2);
    await waitFor(async () => {
      expect(await poolLists(organizationId)).toHaveLength(2);
    });
  });

  test("a refused edit lists every unknown location and product, and moves nothing", async () => {
    const [place, store] = await Promise.all([createLocation(), openShop()]);
    const missing = crypto.randomUUID();
    expect(
      (
        await stores({ storeId: store.id }).patch(
          {
            name: "Renamed in vain",
            locations: [place.id, missing],
            products: { add: [missing] },
          },
          { headers: { "x-version": store.version } },
        )
      ).error,
    ).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            { code: "LOCATION_NOT_FOUND", field: "locations", ids: [missing] },
            { code: "PRODUCT_NOT_FOUND", field: "products", ids: [missing] },
          ],
        },
      },
    });
    expect((await stores({ storeId: store.id }).get()).data).toMatchObject({
      version: store.version,
      locations: [main.id],
    });
  });

  test("two stores on one location never sell the same unit twice", async () => {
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

  test("a checkout and a transfer out of its store never both take the stock", async () => {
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

  test("a checkout and a change of its store's locations leave the stock exact", async () => {
    const [place, product, store] = await Promise.all([
      createLocation(),
      createProduct(4),
      openShop(),
    ]);
    const [bought, moved] = await race(
      testDb,
      storeTable,
      store.id,
      () => buy(store, product.variantId, 2),
      () =>
        stores({ storeId: store.id }).patch(
          { locations: [place.id] },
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

  test("a location's delete and a store that takes it never leave the store without one", async () => {
    const [kept, spare] = await Promise.all([
      createLocation(),
      createLocation(),
    ]);
    const store = await openShop([kept.id]);
    const [deleted, edited] = await race(
      testDb,
      locationTable,
      spare.id,
      () => locations({ locationId: spare.id }).delete(),
      () =>
        stores({ storeId: store.id }).patch(
          { locations: [spare.id] },
          { headers: { "x-version": store.version } },
        ),
    );
    expect([deleted.error === null, edited.error === null].toSorted()).toEqual([
      false,
      true,
    ]);
    expect(deleted.error ?? edited.error).toMatchObject(
      deleted.error
        ? { status: 409, value: { code: "LAST_STORE_LOCATION" } }
        : {
            status: 422,
            value: {
              code: "PATCH_REJECTED",
              details: {
                problems: [{ code: "LOCATION_NOT_FOUND", ids: [spare.id] }],
              },
            },
          },
    );
    expect((await stores({ storeId: store.id }).get()).data?.locations).toEqual(
      [deleted.error ? spare.id : kept.id],
    );
    await expectNoDrift(testDb);
  });

  test("ships and refunds a split line at the locations that reserved it", async () => {
    const [first, second, product] = await Promise.all([
      createLocation(),
      createLocation(),
      createProduct(8),
    ]);
    const store = await openShop([first.id, second.id]);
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

  test("purges the shop lists when a store's stock turns low while the total does not", async () => {
    const [place, product] = await Promise.all([
      createLocation(),
      createProduct(10, 3),
    ]);
    const local = await openShop([place.id]);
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

  test("caps an organization at its location limit", async () => {
    const { cookie } = await createMember(testDb);
    const own = { headers: { cookie } };
    const theirs = treaty(locationRouter, own).locations;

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
  });
});
