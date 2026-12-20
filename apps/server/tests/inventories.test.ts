import { afterAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import type * as InventoryModel from "@rechop/server/modules/inventories/model";
import { locationRouter } from "@rechop/server/modules/locations";
import { ordersRouter } from "@rechop/server/modules/orders";
import { orderService } from "@rechop/server/modules/orders/service";
import { productsRouter } from "@rechop/server/modules/products";
import { refreshListing } from "@rechop/server/modules/products/helpers/listing";
import { eq, inArray } from "drizzle-orm";

import {
  imageTable,
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
} from "../drizzle/schema";
import { priced, testDb } from "./setup";
import { listingDrift } from "./utils/drift";
import {
  createLinkedVariant,
  createSessionCookie,
  createShopper,
  createTestCategory,
  createTestOrder,
  createTestStock,
  createTestUser,
  createTestVariant,
  expectDefined,
  expectNoDrift,
  expectSingle,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  randomLowerString,
  sessionOf,
  shippingAddress,
  translated,
} from "./utils/helper";
import { recordPurges } from "./utils/storefront";

await mockUtapi();
await mockStripe();
const headers = { cookie: await createSessionCookie(testDb) };
const api = treaty(inventoryRouter, { headers });
const productsApi = treaty(productsRouter, { headers });
const locationsApi = treaty(locationRouter, { headers });
const ordersApi = treaty(ordersRouter, { headers });
const image = `${import.meta.dir}/public/cumin.webp`;

describe.concurrent("Inventory routes", () => {
  const missingId = "00000000-0000-4000-8000-000000000000";
  const name = () => `sachet ${randomLowerString()}`;

  const sachets = async (quantity = 10) => {
    const { data } = await api.inventories.post({
      name: name(),
      dimension: "COUNT",
      quantity,
    });
    expectDefined(data);
    return data;
  };

  const productDrawing = async (inventoryId: string, ...amounts: number[]) => {
    const perUnit = amounts.length ? amounts : [1];
    const many = perUnit.length > 1;
    const category = await createTestCategory({
      testDb,
      attributeCount: many ? 1 : 0,
      attributeValueCount: many ? perUnit.length : undefined,
    });
    const values = category.attributes[0]?.values ?? [];
    const { data } = await productsApi.products.post({
      translations: translated(
        `kit ${randomLowerString()}`,
        "draws from a stock no product owns",
      ),
      status: "PUBLISHED",
      categoryId: category.id,
      variants: perUnit.map((quantityPerUnit, i) => ({
        prices: priced(500),
        attributeValueIds: values[i] ? [values[i].id] : [],
        stock: [{ inventoryId, quantityPerUnit }],
      })),
      images: [{ position: 0, file: file(image) }],
    });
    expectDefined(data);
    return data;
  };

  const read = async (productId: string) => {
    const { data } = await productsApi
      .products({ id: productId })
      .get({ query: { locale: LOCALE } });
    expectSingle(data);
    const product = data;
    const text = product.translations[LOCALE];
    expectDefined(text);
    return { ...product, ...text };
  };
  const textOf = ({
    translations,
  }: {
    translations: Record<string, { name: string; slug: string }>;
  }) => {
    const text = translations[LOCALE];
    expectDefined(text);
    return text;
  };

  test.each([
    ["anonymous", 401],
    ["user", 403],
  ] as const)("requests are refused to %s", async (role, expected) => {
    const [stock, variant] = await Promise.all([
      sachets(),
      createTestVariant(testDb),
    ]);
    const client = treaty(inventoryRouter, {
      headers:
        role === "user"
          ? { cookie: await createSessionCookie(testDb, "customer") }
          : {},
    });
    const one = client.inventories({ id: stock.id });
    const results = await Promise.all([
      client.inventories.post({
        name: name(),
        dimension: "COUNT",
        quantity: 1,
      }),
      one.patch({ adjust: 1 }),
      one.delete(),
      client.inventories.get({ query: {} }),
      client.inventories.facets.get({ query: {} }),
      one.get(),
      one.products.get({ query: {} }),
      client.inventories.assembly({ variantId: variant.id }).get(),
      client.inventories
        .assembly({ variantId: variant.id })
        .post({ quantity: 1 }),
      client.inventories
        .assembly({ variantId: variant.id })
        .post({ quantity: -1 }),
    ]);
    expect(results.map(({ status }) => status)).toEqual(
      new Array(10).fill(expected),
    );
    expect((await api.inventories({ id: stock.id }).get()).data).toEqual(stock);
  });

  test("returns the same object from post, patch, getById and the list", async () => {
    const { data: created, status } = await api.inventories.post({
      name: name(),
      dimension: "MASS",
      quantity: 5000,
      lowStockAt: 100,
    });
    expect(status).toBe(201);
    expectDefined(created);
    expect(created).toMatchObject({
      productId: null,
      productName: null,
      productImg: null,
      dimension: "MASS",
      quantity: 5000,
      lowStockAt: 100,
      usedBy: { products: 0, variants: 0 },
    });
    const renamed = name();
    const { data: patched } = await api
      .inventories({ id: created.id })
      .patch({ name: renamed, adjust: -1000, lowStockAt: 50 });
    expect(patched).toEqual({
      ...created,
      name: renamed,
      quantity: 4000,
      lowStockAt: 50,
    });
    const [{ data: byId }, { data: list }] = await Promise.all([
      api.inventories({ id: created.id }).get(),
      api.inventories.get({ query: { name: renamed } }),
    ]);
    expectDefined(patched);
    expect(byId).toEqual(patched);
    expect(list).toEqual([patched]);
  });

  test("lists the stocks of products with the name of their owner", async () => {
    const variant = await createTestVariant(testDb);
    const { data } = await api.inventories({ id: variant.inventoryId }).get();
    const owner = await read(variant.productId);
    expect(data).toMatchObject({
      productId: variant.productId,
      productName: owner.name,
      productSlug: owner.slug,
      productImg: null,
      usedBy: { products: 1, variants: 1 },
    });
  });

  test("shows the cover of the product that owns the stock", async () => {
    const variant = await createTestVariant(testDb);
    const url = `https://mock-uploadthing.com/${randomLowerString()}.webp`;
    await testDb.db.insert(imageTable).values({
      id: Bun.randomUUIDv7(),
      position: 0,
      productId: variant.productId,
      keyThumb: url,
      keyMedium: url,
      keyLarge: url,
      urlThumb: url,
      urlMedium: url,
      urlLarge: url,
    });
    const { data } = await api.inventories({ id: variant.inventoryId }).get();
    expect(data?.productImg).toBe(url);
  });

  test.each([
    ["an empty name", { name: "", dimension: "COUNT", quantity: 1 }],
    ["an unknown dimension", { name: "x", dimension: "TIME", quantity: 1 }],
    ["a negative quantity", { name: "x", dimension: "COUNT", quantity: -1 }],
    [
      "an unknown property",
      { name: "x", dimension: "COUNT", quantity: 1, productId: missingId },
    ],
  ])("rejects %s", async (_, body) => {
    const { status } = await api.inventories.post(body as never);
    expect(status).toBe(422);
  });

  test("changes nothing with an empty patch, and 404s on a missing stock", async () => {
    const stock = await sachets();
    const one = api.inventories({ id: stock.id });
    const before = await one.get();
    expectDefined(before.data);
    const empty = await one.patch({});
    expect(empty.status).toBe(200);
    expect(empty.data).toEqual(before.data);
    const missing = api.inventories({ id: missingId });
    const results = await Promise.all([
      missing.get(),
      missing.patch({ adjust: 1 }),
      missing.delete(),
      missing.products.get({ query: {} }),
    ]);
    for (const { status, error } of results) {
      expect(status).toBe(404);
      expect(error?.value).toMatchObject({ code: "INVENTORY_NOT_FOUND" });
    }
  });

  test("refuses a name another shared stock has, and adjusts out of bounds", async () => {
    const [first, second] = await Promise.all([sachets(), sachets(5)]);
    const taken = await api.inventories.post({
      name: first.name,
      dimension: "COUNT",
      quantity: 1,
    });
    expect(taken.status).toBe(409);
    expect(taken.error?.value).toMatchObject({
      code: "STOCK_NAME_ALREADY_EXISTS",
    });
    const one = api.inventories({ id: second.id });
    const renamed = await one.patch({ name: first.name });
    expect(renamed.error?.value).toMatchObject({
      code: "STOCK_NAME_ALREADY_EXISTS",
    });
    const below = await one.patch({ adjust: -6 });
    expect(below.status).toBe(409);
    expect(below.error?.value).toMatchObject({ code: "INSUFFICIENT_STOCK" });
    expect((await one.get()).data).toEqual(second);
  });

  test("shows every product drawing from a shared stock its quantity, as it moves", async () => {
    const stock = await sachets(3);
    const [first, second] = await Promise.all([
      productDrawing(stock.id),
      productDrawing(stock.id, 2),
    ]);
    expect([first, second]).toMatchObject([
      { stockState: "in", totalStock: null, variants: [{ available: 3 }] },
      { stockState: "in", totalStock: null, variants: [{ available: 1 }] },
    ]);
    const { stale } = await recordPurges(() =>
      api.inventories({ id: stock.id }).patch({ adjust: -2 }),
    );
    expect(stale).toEqual(
      [
        `org:${testDb.shopOrganizationId}:products`,
        `product:${second.id}`,
      ].toSorted(),
    );
    expect(await read(first.id)).toMatchObject({
      version: first.version,
      stockState: "in",
      totalStock: null,
      variants: [{ available: 1 }],
    });
    expect(await read(second.id)).toMatchObject({
      stockState: "out",
      variants: [{ available: 0 }],
    });
    const lowered = await recordPurges(() =>
      api.inventories({ id: stock.id }).patch({ lowStockAt: 1 }),
    );
    expect(lowered.stale).toEqual([]);
    expect(await read(first.id)).toMatchObject({
      version: first.version,
      stockState: "in",
    });
    const drift = await listingDrift(testDb);
    expect(drift).not.toContain(first.id);
    expect(drift).not.toContain(second.id);
  });

  test("rejects an id that is not a lowercase uuid", async () => {
    const stock = await sachets();
    const { status } = await api
      .inventories({ id: stock.id.toUpperCase() })
      .get();
    expect(status).toBe(422);
  });

  test("purges the product and the shop lists when a new threshold alerts one of its stocks, even if its listing stays low", async () => {
    const [alerted, quiet] = await Promise.all([
      createTestStock(testDb, { onHand: 5, lowStockAt: 5 }),
      createTestStock(testDb, { onHand: 5 }),
    ]);
    const variant = await createLinkedVariant(testDb, [
      { inventoryId: alerted.id, quantityPerUnit: 1 },
      { inventoryId: quiet.id, quantityPerUnit: 1 },
    ]);
    await testDb.db.transaction(async (tx) => {
      await tx
        .update(inventoryTable)
        .set({ productId: variant.productId })
        .where(inArray(inventoryTable.id, [alerted.id, quiet.id]));
      await refreshListing(tx, [variant.productId]);
    });
    expect(await read(variant.productId)).toMatchObject({ stockState: "low" });
    const { stale } = await recordPurges(() =>
      api.inventories({ id: quiet.id }).patch({ lowStockAt: 5 }),
    );
    expect(stale).toEqual(
      [
        `org:${testDb.shopOrganizationId}:products`,
        `product:${variant.productId}`,
      ].toSorted(),
    );
  });

  test("lists the products drawing from a stock by name, with their variants and amounts per sale", async () => {
    const stock = await sachets();
    const [pair, single] = await Promise.all([
      productDrawing(stock.id, 1, 3),
      productDrawing(stock.id, 2),
    ]);
    const one = api.inventories({ id: stock.id });
    const [{ data: byId }, { data: products }, { data: page }, beyond] =
      await Promise.all([
        one.get(),
        one.products.get({ query: {} }),
        one.products.get({ query: { skip: 1, take: 1 } }),
        one.products.get({ query: { take: 101 } }),
      ]);
    expect(byId?.usedBy).toEqual({ products: 2, variants: 3 });
    const [pairCover, singleCover] = await Promise.all([
      read(pair.id),
      read(single.id),
    ]);
    const coverOf = (cover: typeof pairCover) =>
      cover.images.find(({ position }) => position === 0)?.urlThumb ?? null;
    const expected = [
      {
        productId: pair.id,
        productName: textOf(pair).name,
        productSlug: textOf(pair).slug,
        productImg: coverOf(pairCover),
        variants: 2,
        minPerUnit: 1,
        maxPerUnit: 3,
      },
      {
        productId: single.id,
        productName: textOf(single).name,
        productSlug: textOf(single).slug,
        productImg: coverOf(singleCover),
        variants: 1,
        minPerUnit: 2,
        maxPerUnit: 2,
      },
    ].toSorted((a, b) => (a.productName < b.productName ? -1 : 1));
    expect(products).toEqual(expected);
    expect(page).toEqual(expected.slice(1));
    expect(beyond.status).toBe(422);
  });

  test("counts every product drawing from the stock of another product", async () => {
    const variant = await createTestVariant(testDb);
    await productDrawing(variant.inventoryId, 2);
    const one = api.inventories({ id: variant.inventoryId });
    const [{ data: stock }, { data: products }] = await Promise.all([
      one.get(),
      one.products.get({ query: {} }),
    ]);
    expect(stock?.usedBy).toEqual({ products: 2, variants: 2 });
    expect(products?.map(({ productId }) => productId)).toContain(
      variant.productId,
    );
  });

  test("renames, alerts and adjusts the stock of a product and refreshes its listing, but deletes it only from its product", async () => {
    const variant = await createTestVariant(testDb, { stock: 4 });
    const one = api.inventories({ id: variant.inventoryId });
    const { data: before } = await one.get();
    expectDefined(before);
    const renamed = name();
    const { data: edited } = await one.patch({ name: renamed, lowStockAt: 4 });
    expectDefined(edited);
    expect(edited).toEqual({
      ...before,
      name: renamed,
      lowStockAt: 4,
      state: "low",
    });
    expect(await read(variant.productId)).toMatchObject({ stockState: "low" });
    const refused = await one.delete();
    expect(refused.status).toBe(409);
    expect(refused.error?.value).toMatchObject({
      code: "STOCK_OWNED_BY_PRODUCT",
    });
    expect((await one.get()).data).toEqual(edited);

    const { data: emptied } = await one.patch({ adjust: -4 });
    expect(emptied).toEqual({ ...edited, quantity: 0, state: "out" });
    expect(await read(variant.productId)).toMatchObject({
      stockState: "out",
      totalStock: 0,
    });
    await Promise.all([one.patch({ adjust: 3 }), one.patch({ adjust: 3 })]);
    expect(await read(variant.productId)).toMatchObject({
      stockState: "in",
      totalStock: 6,
    });
  });

  test("filters by state and owner, lists the most urgent first, and counts each facet", async () => {
    const prefix = randomLowerString();
    const create = async (suffix: string, quantity: number) => {
      const { data } = await api.inventories.post({
        name: `${prefix} ${suffix}`,
        dimension: "COUNT",
        quantity,
        lowStockAt: 5,
      });
      expectDefined(data);
      return data;
    };
    const [healthy, low, out] = await Promise.all([
      create("a", 50),
      create("b", 5),
      create("c", 0),
    ]);
    const variant = await createTestVariant(testDb, {
      stock: 1,
      lowStockAt: 5,
    });
    await testDb.db
      .update(inventoryTable)
      .set({ name: `${prefix} d` })
      .where(eq(inventoryTable.id, variant.inventoryId));
    const owned = (await api.inventories({ id: variant.inventoryId }).get())
      .data;
    expectDefined(owned);

    const list = (query: Pick<InventoryModel.getQuery, "state" | "owner">) =>
      api.inventories.get({ query: { name: prefix, ...query } });
    const [all, outOnly, lowOnly, shared, products, lowShared] =
      await Promise.all([
        list({}),
        list({ state: "out" }),
        list({ state: "low" }),
        list({ owner: "shared" }),
        list({ owner: "product" }),
        list({ state: "low", owner: "shared" }),
      ]);
    expect(all.data).toEqual([out, low, owned, healthy]);
    expect(outOnly.data).toEqual([out]);
    expect(lowOnly.data).toEqual([low, owned]);
    expect(shared.data).toEqual([out, low, healthy]);
    expect(products.data).toEqual([owned]);
    expect(lowShared.data).toEqual([low]);

    const [{ data: facets }, { data: narrowed }] = await Promise.all([
      api.inventories.facets.get({ query: { name: prefix } }),
      api.inventories.facets.get({
        query: { name: prefix, state: "low", owner: "shared" },
      }),
    ]);
    expect(facets).toEqual({
      state: { all: 4, out: 1, low: 2 },
      owner: { shared: 3, product: 1 },
      sale: { selling: 1, idle: 3 },
      restock: { out: 0, low: 1 },
      reserved: 0,
      unused: 3,
      openOrders: 0,
    });
    expect(narrowed).toEqual({
      state: { all: 3, out: 1, low: 1 },
      owner: { shared: 1, product: 1 },
      sale: { selling: 0, idle: 1 },
      restock: { out: 0, low: 0 },
      reserved: 0,
      unused: 3,
      openOrders: 0,
    });
  });

  test("sorts by level: out first, then the closest to running out, everywhere or at a location", async () => {
    const prefix = randomLowerString();
    const create = async (
      suffix: string,
      quantity: number,
      lowStockAt: number,
    ) => {
      const { data } = await api.inventories.post({
        name: `${prefix} ${suffix}`,
        dimension: "COUNT",
        quantity,
        lowStockAt,
      });
      expectDefined(data);
      return data;
    };
    const [half, tenth, empty, plenty, short] = await Promise.all([
      create("a", 50, 100),
      create("b", 2, 20),
      create("c", 0, 5),
      create("d", 50, 5),
      create("e", 30, 5),
    ]);
    await productDrawing(short.id, 1, 101);
    const { data: lyon } = await locationsApi.locations.post({
      name: randomLowerString(),
    });
    expectDefined(lyon);
    const listed = async (query: InventoryModel.getQuery) => {
      const { data, error } = await api.inventories.get({
        query: { name: prefix, ...query },
      });
      expect(error).toBeNull();
      return data?.map(({ id }) => id);
    };
    const byLevel = [empty.id, tenth.id, short.id, half.id, plenty.id];
    expect(await listed({ sortBy: "level" })).toEqual(byLevel);
    expect(await listed({ sortBy: "level", skip: 1, take: 2 })).toEqual(
      byLevel.slice(1, 3),
    );
    expect(await listed({ sortBy: "level", state: "low" })).toEqual(
      byLevel.slice(1, 4),
    );
    expect(await listed({ sortBy: "level", sale: "selling" })).toEqual([
      short.id,
    ]);
    const byName = [empty.id, half.id, tenth.id, short.id, plenty.id];
    expect(await listed({})).toEqual(byName);
    expect(await listed({ sortBy: "name" })).toEqual(byName);

    await Promise.all(
      [
        { id: half.id, count: 3 },
        { id: tenth.id, count: 19 },
        { id: plenty.id, count: 1 },
      ].map(async ({ id, count }) => {
        const { error } = await api
          .inventories({ id })
          .patch({ count, locationId: lyon.id });
        expect(error).toBeNull();
      }),
    );
    expect(await listed({ sortBy: "level", locationId: lyon.id })).toEqual([
      half.id,
      plenty.id,
      tenth.id,
    ]);

    const { error } = await api.inventories.get({
      // @ts-expect-error an unknown sort is rejected
      query: { sortBy: "quantity" },
    });
    expect(error).toMatchObject({ status: 422 });
  });

  test("sells a stock while a published product draws from it, and filters and counts by sale", async () => {
    const stock = await sachets();
    expect(stock.selling).toBe(false);
    const [first, second] = await Promise.all([
      productDrawing(stock.id),
      productDrawing(stock.id),
    ]);
    const selling = async () =>
      (await api.inventories({ id: stock.id }).get()).data?.selling;
    expect(await selling()).toBe(true);

    await productsApi
      .products({ id: first.id })
      .patch({ status: "DRAFT" }, { headers: { "x-version": first.version } });
    expect(await selling()).toBe(true);
    await productsApi.products.bulk.patch({
      products: [
        { id: second.id, version: second.version, status: "ARCHIVED" },
      ],
    });
    expect(await selling()).toBe(false);

    const query = { name: stock.name };
    const [idle, sold, facets] = await Promise.all([
      api.inventories.get({ query: { ...query, sale: "idle" } }),
      api.inventories.get({ query: { ...query, sale: "selling" } }),
      api.inventories.facets.get({ query }),
    ]);
    expect(idle.data).toMatchObject([{ id: stock.id, selling: false }]);
    expect(sold.data).toEqual([]);
    expect(facets.data).toMatchObject({
      sale: { selling: 0, idle: 1 },
      restock: { out: 0, low: 0 },
    });

    await productsApi.products.bulk.patch({
      products: [
        { id: first.id, version: first.version + 1, status: "PUBLISHED" },
        { id: second.id, version: second.version + 1, status: "PUBLISHED" },
      ],
    });
    expect(await selling()).toBe(true);
    await expectNoDrift(testDb);
  });

  test("keeps every stock selling flag exact while statuses and links change concurrently", async () => {
    const [stock, other] = await Promise.all([sachets(), sachets()]);
    const products = await Promise.all(
      Array.from({ length: 4 }, () => productDrawing(stock.id)),
    );
    const [moved, ...rest] = products;
    expectDefined(moved);
    const [variant] = moved.variants;
    expectDefined(variant);
    const [bulk, relinked, ...archived] = await Promise.all([
      productsApi.products.bulk.patch({
        products: products.map(({ id, version }) => ({
          id,
          version,
          status: "DRAFT",
        })),
      }),
      productsApi.products({ id: moved.id }).patch(
        {
          variants: {
            update: [
              {
                id: variant.id,
                stock: [{ inventoryId: other.id, quantityPerUnit: 1 }],
              },
            ],
          },
        },
        { headers: { "x-version": moved.version } },
      ),
      ...rest.map((product) =>
        productsApi
          .products({ id: product.id })
          .patch(
            { status: "ARCHIVED" },
            { headers: { "x-version": product.version } },
          ),
      ),
    ]);
    expect([200, 422]).toContain(bulk.status);
    for (const { status } of [relinked, ...archived]) {
      expect([200, 409]).toContain(status);
    }
    expect((await read(moved.id)).variants[0]?.stock).toMatchObject([
      { inventoryId: relinked.status === 200 ? other.id : stock.id },
    ]);
    const final = await Promise.all(products.map(({ id }) => read(id)));
    expect((await api.inventories({ id: stock.id }).get()).data?.selling).toBe(
      final.some(
        (product) =>
          product.status === "PUBLISHED" &&
          product.variants.some(({ stock: links }) =>
            links?.some((link) => link.inventoryId === stock.id),
          ),
      ),
    );
    await expectNoDrift(testDb);
  });

  test("counts the stocks and the open orders the filters keep, and the shared stocks nothing draws from", async () => {
    const prefix = randomLowerString();
    const create = async (suffix: string) => {
      const { data } = await api.inventories.post({
        name: `${prefix} ${suffix}`,
        dimension: "COUNT",
        quantity: 5,
      });
      expectDefined(data);
      return data;
    };
    const [, drawn] = await Promise.all([create("idle"), create("drawn")]);
    const product = await productDrawing(drawn.id);
    const shopper = await createShopper(testDb);
    const checkout = await shopper.order({
      items: [{ variantId: product.variants[0]?.id ?? "", quantity: 2 }],
      shippingAddress,
      locale: LOCALE,
    });
    expect(checkout.status).toBe(201);
    const [shared, owned] = await Promise.all([
      api.inventories.facets.get({ query: { name: prefix } }),
      api.inventories.facets.get({ query: { name: prefix, owner: "product" } }),
    ]);
    expect(shared.data).toMatchObject({
      reserved: 1,
      unused: 1,
      openOrders: 1,
    });
    expect(owned.data).toMatchObject({ reserved: 0, openOrders: 0 });
  });

  test.each([
    ["an unknown state", { state: "empty" }],
    ["an unknown owner", { owner: "nobody" }],
    ["an unknown filter", { stock: "low" }],
  ])("rejects %s in the list and the facets", async (_, query) => {
    const results = await Promise.all([
      api.inventories.get({ query: query as never }),
      api.inventories.facets.get({ query: query as never }),
    ]);
    expect(results.map(({ status }) => status)).toEqual([422, 422]);
  });

  test("calls a stock low once a variant cannot draw from it, and out once none can", async () => {
    const stock = await sachets(30);
    const [small, large] = await Promise.all([
      productDrawing(stock.id, 10),
      productDrawing(stock.id, 50),
    ]);
    const one = api.inventories({ id: stock.id });
    expect((await one.get()).data).toMatchObject({ state: "low" });
    expect(await read(large.id)).toMatchObject({ stockState: "out" });

    expect((await one.patch({ adjust: -25 })).data).toMatchObject({
      quantity: 5,
      state: "out",
    });
    expect(await read(small.id)).toMatchObject({ stockState: "out" });
    const query = { name: stock.name };
    const [{ data: low }, { data: out }, { data: facets }] = await Promise.all([
      api.inventories.get({ query: { ...query, state: "low" } }),
      api.inventories.get({ query: { ...query, state: "out" } }),
      api.inventories.facets.get({ query }),
    ]);
    expect(low).toEqual([]);
    expect(out).toMatchObject([{ id: stock.id }]);
    expect(facets?.state).toEqual({ all: 1, out: 1, low: 0 });
  });

  test("sets a counted quantity minus what pending and paid orders still have to ship", async () => {
    const userId = await createTestUser(testDb);
    const [paid, prepared] = await Promise.all([
      createTestOrder(testDb, userId, "PAID"),
      createTestOrder(testDb, userId, "PAID", { shipping: "PREPARED" }),
    ]);
    const stockOf = async (orderId: string) => {
      const [row] = await testDb.db
        .select({
          inventoryId: orderItemInventoryTable.inventoryId,
          productId: orderItemTable.productId,
        })
        .from(orderItemInventoryTable)
        .innerJoin(
          orderItemTable,
          eq(orderItemTable.id, orderItemInventoryTable.orderItemId),
        )
        .where(eq(orderItemTable.orderId, orderId));
      expectDefined(row?.inventoryId);
      expectDefined(row.productId);
      return { inventoryId: row.inventoryId, productId: row.productId };
    };
    const [owed, shipped] = await Promise.all([
      stockOf(paid.id),
      stockOf(prepared.id),
    ]);
    const [{ data: counted }, { data: free }] = await Promise.all([
      api.inventories({ id: owed.inventoryId }).patch({ count: 5 }),
      api.inventories({ id: shipped.inventoryId }).patch({ count: 5 }),
    ]);
    expect(counted).toMatchObject({ quantity: 4 });
    expect(free).toMatchObject({ quantity: 5 });
    expect(await read(owed.productId)).toMatchObject({ totalStock: 4 });

    const short = await api
      .inventories({ id: owed.inventoryId })
      .patch({ count: 0 });
    expect(short.status).toBe(409);
    expect(short.error?.value).toMatchObject({ code: "INSUFFICIENT_STOCK" });
  });

  test.each([
    [
      "a zero adjustment",
      { adjust: 0 },
      "/adjust",
      "Adjust by a whole number from -1000000000000 to 1000000000000, other than 0.",
    ],
    [
      "a count with a name",
      { count: 3, name: "x" },
      "/count",
      "There is no field count in the body: send only the fields this route documents.",
    ],
    [
      "a count with an adjustment",
      { count: 3, adjust: 1 },
      "/count",
      "There is no field count in the body: send only the fields this route documents.",
    ],
    ["a negative count", { count: -1 }, "/count", "must be >= 0"],
  ])("rejects %s", async (_, body, property, detail) => {
    const stock = await sachets();
    const { error } = await api
      .inventories({ id: stock.id })
      .patch(body as never);
    expect(error).toMatchObject({ status: 422, value: { detail, property } });
  });

  test("finds stocks by their product's name, and takes wildcards literally", async () => {
    const variant = await createTestVariant(testDb);
    const product = await read(variant.productId);
    const { data: byProduct } = await api.inventories.get({
      query: { name: product.name },
    });
    expect(byProduct).toMatchObject([{ id: variant.inventoryId }]);

    const stock = await sachets();
    const { data: wildcard } = await api.inventories.get({
      query: { name: stock.name.replace("t", "_") },
    });
    expect(wildcard).toEqual([]);
  });

  test("deletes a stock only once no variant draws from it", async () => {
    const stock = await sachets();
    const product = await productDrawing(stock.id);
    const one = api.inventories({ id: stock.id });
    const used = await one.delete();
    expect(used.status).toBe(409);
    expect(used.error?.value).toMatchObject({ code: "STOCK_IN_USE" });
    expect((await one.get()).data).toEqual({
      ...stock,
      maxPerUnit: 1,
      selling: true,
      usedBy: { products: 1, variants: 1 },
    });

    await productsApi.products({ id: product.id }).delete();
    expect((await one.delete()).status).toBe(200);
    expect((await one.get()).status).toBe(404);
  });

  test("refuses to delete a stock a pending order reserves", async () => {
    const stock = await sachets();
    const variant = await createLinkedVariant(testDb, [
      { inventoryId: stock.id, quantityPerUnit: 1 },
    ]);
    const shopper = await createShopper(testDb);
    const { data: checkout } = await shopper.order({
      items: [{ variantId: variant.id, quantity: 2 }],
      shippingAddress,
      locale: LOCALE,
    });
    expectDefined(checkout);
    const one = api.inventories({ id: stock.id });
    expect((await one.get()).data?.quantity).toBe(8);
    const reserved = await one.delete();
    expect(reserved.status).toBe(409);
    expect(reserved.error?.value).toMatchObject({ code: "STOCK_RESERVED" });

    const { order } = checkout;
    await orderService.cancelPending(
      await sessionOf(testDb, order.id),
      order.id,
    );
    expect((await one.get()).data?.quantity).toBe(10);
    await productsApi.products({ id: variant.productId }).delete();
    expect((await one.delete()).status).toBe(200);
  });

  test("refuses to delete a stock until its prepared orders ship, as a refund would return to it", async () => {
    const stock = await sachets();
    const variant = await createLinkedVariant(testDb, [
      { inventoryId: stock.id, quantityPerUnit: 1 },
    ]);
    const shopper = await createShopper(testDb);
    const { data: checkout } = await shopper.order({
      items: [{ variantId: variant.id, quantity: 2 }],
      shippingAddress,
      locale: LOCALE,
    });
    expectDefined(checkout);
    const { order } = checkout;
    await orderService.handleOrderPaid(
      await sessionOf(testDb, order.id),
      order.id,
      null,
      order.totalAmount,
    );
    const [parcel] = order.fulfillments;
    expectDefined(parcel);
    const prepared = await ordersApi
      .orders({ id: order.id })
      .fulfillments({ fulfillmentId: parcel.id })
      .patch({
        status: "PREPARED",
      });
    expect(prepared.error).toBeNull();
    await productsApi.products({ id: variant.productId }).delete();
    const one = api.inventories({ id: stock.id });
    expect((await one.get()).data).toMatchObject({ quantity: 8, reserved: 0 });
    const unshipped = await one.delete();
    expect(unshipped.status).toBe(409);
    expect(unshipped.error?.value).toMatchObject({ code: "STOCK_RESERVED" });

    const shipped = await ordersApi
      .orders({ id: order.id })
      .fulfillments({ fulfillmentId: parcel.id })
      .patch({
        status: "SHIPPED",
        trackingNumber: "6A123",
      });
    expect(shipped.error).toBeNull();
    expect((await one.delete()).status).toBe(200);
  });
});

afterAll(() => expectNoDrift(testDb));
