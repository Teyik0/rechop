import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { cartRouter } from "@rechop/server/modules/carts";
import { ordersRouter } from "@rechop/server/modules/orders";
import type * as PriceListModel from "@rechop/server/modules/price-lists/model";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { storeRouter } from "@rechop/server/modules/stores";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import { eq } from "drizzle-orm";

import { priceListTable, productTable, storeTable } from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import {
  createMember,
  createSessionCookie,
  createShop,
  createShopper,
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
  runBlocked,
  shippingAddress,
  shopOrigin,
  translated,
} from "./utils/helper";
import { serveDomains, shopPriceListId } from "./utils/stores";

await mockUtapi();
const image = `${import.meta.dir}/public/cumin.webp`;
const query = { query: { locale: LOCALE } };
const cookie = await createSessionCookie(testDb);
const member = { headers: { cookie } };
const { products } = treaty(productsRouter, member);
const { stores } = treaty(storeRouter, member);
const anyone = treaty(storeRouter);

let stripe: Awaited<ReturnType<typeof mockStripe>>;

beforeAll(async () => {
  stripe = await mockStripe();
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
});

const createStore = (
  options: Pick<Partial<StoreModel.postBody>, "currency" | "prices"> = {},
) => createShop(cookie, options);

const createProduct = async (prices: PriceListModel.priceEntry[]) => {
  const category = await createTestCategory({ testDb });
  const { data, error } = await products.post({
    translations: translated(`cumin ${randomLowerString(8)}`),
    status: "PUBLISHED",
    categoryId: category.id,
    images: [{ position: 0, file: file(image) }],
    ...ownStock([
      { prices, inventory: { quantity: 10 }, attributeValueIds: [] },
    ]),
  });
  expect(error).toBeNull();
  expectSingle(data);
  const [variant] = data.variants;
  expectDefined(variant);
  return { product: data, variant };
};

const pricesOf = async (productId: string) => {
  const { data, error } = await products({ id: productId }).get(query);
  expect(error).toBeNull();
  expectSingle(data);
  return data.variants[0]?.prices;
};

const editPrices = async (
  product: { id: string; version: number },
  variantId: string,
  prices: PriceListModel.PriceEdits,
) =>
  await products({ id: product.id }).patch(
    { variants: { update: [{ id: variantId, prices }] } },
    { headers: { "x-version": product.version } },
  );

const shelf = async (storeId: string, name: string) => {
  const { data, error } = await anyone
    .stores({ storeId })
    .products.get({ query: { locale: LOCALE, name } });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const problemsOf = (error: unknown) => {
  const value = (error as { value?: unknown } | null)?.value as
    { code?: string; details?: { problems?: unknown[] } } | undefined;
  return value?.code === "PATCH_REJECTED"
    ? (value.details?.problems ?? [])
    : [];
};

describe.concurrent("Store prices", () => {
  test("prices a variant per store, and edits each one through operations", async () => {
    const [pro, abroad] = await Promise.all([
      createStore(),
      createStore({ currency: "USD" }),
    ]);
    expect(pro).toMatchObject({ currency: "EUR", sharesPricesWith: [] });
    const { product, variant } = await createProduct([
      { storeId: spiceWorldStoreId, amount: 500 },
      { storeId: pro.id, amount: 450 },
    ]);
    expect(variant.prices).toEqual({
      [spiceWorldStoreId]: 500,
      [pro.id]: 450,
    });

    const { data: edited, error } = await editPrices(product, variant.id, {
      create: [{ storeId: abroad.id, amount: 700 }],
      update: [{ storeId: spiceWorldStoreId, amount: 550 }],
      delete: [pro.id],
    });
    expect(error).toBeNull();
    expectSingle(edited);
    expect(edited.version).toBe(product.version + 1);
    expect(edited.variants[0]?.prices).toEqual({
      [spiceWorldStoreId]: 550,
      [abroad.id]: 700,
    });

    const { data: same } = await editPrices(edited, variant.id, {
      update: [{ storeId: spiceWorldStoreId, amount: 550 }],
    });
    expect(same).toMatchObject({ version: edited.version });
  });

  test("sets one price in every store that shares it, and refuses two amounts for them", async () => {
    const base = await createStore();
    const [{ product, variant }, sister] = await Promise.all([
      createProduct([{ storeId: base.id, amount: 500 }]),
      createStore({ prices: { shareWith: base.id } }),
    ]);
    expect(sister.sharesPricesWith).toContain(base.id);
    const { data: listed } = await stores.get();
    expect(
      listed?.find(({ id }) => id === base.id)?.sharesPricesWith,
    ).toContain(sister.id);
    expect(await pricesOf(product.id)).toMatchObject({
      [base.id]: 500,
      [sister.id]: 500,
    });

    const { data: edited, error } = await editPrices(product, variant.id, {
      update: [{ storeId: sister.id, amount: 650 }],
    });
    expect(error).toBeNull();
    expectSingle(edited);
    expect(edited.variants[0]?.prices).toMatchObject({
      [base.id]: 650,
      [sister.id]: 650,
    });

    const conflicting = await editPrices(edited, variant.id, {
      update: [
        { storeId: sister.id, amount: 700 },
        { storeId: base.id, amount: 710 },
      ],
    });
    expect(problemsOf(conflicting.error)).toEqual([
      expect.objectContaining({
        code: "SHARED_PRICE_CONFLICT",
        field: "prices",
        ids: [base.id, sister.id].toSorted(),
      }),
    ]);
    const { error: agreeing } = await editPrices(edited, variant.id, {
      update: [
        { storeId: sister.id, amount: 720 },
        { storeId: base.id, amount: 720 },
      ],
    });
    expect(agreeing).toBeNull();
    expect(await pricesOf(product.id)).toMatchObject({
      [base.id]: 720,
      [sister.id]: 720,
    });
  });

  test("stops sharing, keeping a copy of the prices or starting from none", async () => {
    const base = await createStore();
    const [{ product, variant }, sister] = await Promise.all([
      createProduct([{ storeId: base.id, amount: 500 }]),
      createStore({ prices: { shareWith: base.id } }),
    ]);
    const name = product.translations[LOCALE]?.name ?? "";

    const { data: own, error } = await stores({ storeId: sister.id }).patch({
      prices: { copyFrom: sister.id },
    });
    expect(error).toBeNull();
    expect(own?.sharesPricesWith).toEqual([]);
    expect(await shelf(sister.id, name)).toMatchObject([
      { id: product.id, priceMin: 500 },
    ]);

    const stale = await editPrices(product, variant.id, {
      update: [{ storeId: sister.id, amount: 450 }],
    });
    expect(stale.error).toMatchObject({
      status: 409,
      value: { code: "VERSION_CONFLICT", version: product.version + 1 },
    });
    const { error: unchanged } = await editPrices(
      { id: product.id, version: product.version + 1 },
      variant.id,
      { update: [{ storeId: sister.id, amount: 450 }] },
    );
    expect(unchanged).toBeNull();
    expect(await pricesOf(product.id)).toMatchObject({
      [base.id]: 500,
      [sister.id]: 450,
    });

    const { data: kept } = await stores({ storeId: sister.id }).patch({
      prices: { copyFrom: sister.id },
    });
    expect(kept).toMatchObject({ updatedAt: own?.updatedAt });

    const { error: emptied } = await stores({ storeId: sister.id }).patch({
      prices: {},
    });
    expect(emptied).toBeNull();
    expect(await shelf(sister.id, name)).toEqual([]);
    expect(await pricesOf(product.id)).toEqual({ [base.id]: 500 });
    await expectNoDrift(testDb);
  });

  test("opens a store with a copy of another store's prices", async () => {
    const base = await createStore();
    const { product } = await createProduct([
      { storeId: base.id, amount: 800 },
    ]);
    const copy = await createStore({ prices: { copyFrom: base.id } });
    expect(copy.sharesPricesWith).toEqual([]);
    expect(await pricesOf(product.id)).toMatchObject({
      [base.id]: 800,
      [copy.id]: 800,
    });
    const name = product.translations[LOCALE]?.name ?? "";
    expect(await shelf(copy.id, name)).toMatchObject([
      { id: product.id, priceMin: 800 },
    ]);
  });

  test("copies a price edit into a store that stops sharing, or refuses the edit read before the copy", async () => {
    const base = await createStore();
    const [{ product, variant }, sister] = await Promise.all([
      createProduct([{ storeId: base.id, amount: 500 }]),
      createStore({ prices: { shareWith: base.id } }),
    ]);
    const [edited, detached] = await Promise.all([
      editPrices(product, variant.id, {
        update: [{ storeId: sister.id, amount: 600 }],
      }),
      stores({ storeId: sister.id }).patch({
        prices: { copyFrom: sister.id },
      }),
    ]);
    expect(detached.error).toBeNull();
    const prices = await pricesOf(product.id);
    if (edited.error) {
      expect(edited.error).toMatchObject({
        status: 409,
        value: { code: "VERSION_CONFLICT" },
      });
      expect(prices).toEqual({ [base.id]: 500, [sister.id]: 500 });
    } else {
      expect(prices?.[sister.id]).toBe(600);
      expect(prices?.[base.id]).toBe(600);
    }
  });

  test("refuses an unknown or another merchant's store, and a price edit that does not match", async () => {
    const [{ product, variant }, other, unpriced] = await Promise.all([
      createProduct([{ storeId: spiceWorldStoreId, amount: 500 }]),
      createMember(testDb),
      createStore(),
    ]);
    const foreign = await createShop(other.cookie);
    const unknown = Bun.randomUUIDv7();
    const category = await createTestCategory({ testDb });

    const created = await products.post({
      translations: translated(`cumin ${randomLowerString(8)}`),
      status: "PUBLISHED",
      categoryId: category.id,
      images: [{ position: 0, file: file(image) }],
      ...ownStock([
        {
          prices: [
            { storeId: spiceWorldStoreId, amount: 500 },
            { storeId: foreign.id, amount: 500 },
          ],
          inventory: { quantity: 1 },
          attributeValueIds: [],
        },
      ]),
    });
    expect(created.error).toMatchObject({
      status: 422,
      value: { code: "STORE_NOT_FOUND", ids: [foreign.id] },
    });

    const rejected = await products({ id: product.id }).patch(
      {
        variants: {
          update: [
            {
              id: variant.id,
              prices: {
                create: [
                  { storeId: foreign.id, amount: 600 },
                  { storeId: unknown, amount: 600 },
                ],
              },
            },
          ],
          create: [
            {
              prices: [{ storeId: unknown, amount: 900 }],
              attributeValueIds: [],
              stock: null,
            },
          ],
        },
      },
      { headers: { "x-version": product.version } },
    );
    expect(problemsOf(rejected.error)).toEqual([
      expect.objectContaining({
        field: "prices",
        code: "STORE_NOT_FOUND",
        ids: expect.arrayContaining([foreign.id, unknown]),
      }),
    ]);

    const [missing, twice] = await Promise.all([
      editPrices(product, variant.id, { delete: [unpriced.id] }),
      editPrices(product, variant.id, {
        create: [{ storeId: spiceWorldStoreId, amount: 1 }],
      }),
    ]);
    expect(problemsOf(missing.error)).toEqual([
      expect.objectContaining({
        field: "prices",
        code: "PRICE_NOT_FOUND",
        ids: [variant.id, unpriced.id],
      }),
    ]);
    expect(twice.error).toMatchObject({
      status: 409,
      value: {
        code: "PRICE_ALREADY_EXISTS",
        ids: [variant.id, spiceWorldStoreId],
      },
    });

    const [shared, copied] = await Promise.all([
      stores.post({
        name: `Shop ${randomLowerString(8)}`,
        handle: `shop-${randomLowerString(10)}`,
        locales: [LOCALE],
        defaultLocale: LOCALE,
        currency: "EUR",
        prices: { shareWith: foreign.id },
      }),
      stores({ storeId: unpriced.id }).patch({
        prices: { copyFrom: unknown },
        locales: { add: ["de"] },
      }),
    ]);
    expect(shared.error).toMatchObject({
      status: 422,
      value: { code: "STORE_NOT_FOUND", ids: [foreign.id] },
    });
    expect(problemsOf(copied.error)).toEqual([
      expect.objectContaining({
        field: "prices",
        code: "STORE_NOT_FOUND",
        ids: [unknown],
      }),
      expect.objectContaining({
        field: "locales.add",
        code: "STORE_LOCALE_OFFLINE",
      }),
    ]);
  });

  test("checks a price edit against the prices a store has once it is locked", async () => {
    for (const _ of [1, 2, 3]) {
      // biome-ignore lint/performance/noAwaitInLoops: each round races one edit against one change of prices
      const [base, own] = await Promise.all([createStore(), createStore()]);
      const { product, variant } = await createProduct([
        { storeId: base.id, amount: 500 },
      ]);
      const [created, joined] = await Promise.all([
        editPrices(product, variant.id, {
          create: [{ storeId: own.id, amount: 700 }],
        }),
        stores({ storeId: own.id }).patch({ prices: { shareWith: base.id } }),
      ]);
      expect(joined.error).toBeNull();
      if (created.error) {
        expect(created.error).toMatchObject({
          status: 409,
          value: { code: "PRICE_ALREADY_EXISTS", ids: [variant.id, own.id] },
        });
      }
      expect(await pricesOf(product.id)).toMatchObject({
        [base.id]: 500,
        [own.id]: 500,
      });
    }
  });

  test("copies a store's prices while products it prices are deleted", async () => {
    for (const _ of [1, 2, 3]) {
      // biome-ignore lint/performance/noAwaitInLoops: each round races one copy against the deletes
      const base = await createStore();
      const made = await Promise.all(
        Array.from({ length: 4 }, () =>
          createProduct([{ storeId: base.id, amount: 300 }]),
        ),
      );
      const [copy, ...deleted] = await Promise.all([
        stores.post({
          name: `Shop ${randomLowerString(8)}`,
          handle: `shop-${randomLowerString(10)}`,
          locales: [LOCALE],
          defaultLocale: LOCALE,
          currency: "EUR",
          prices: { copyFrom: base.id },
        }),
        ...made.map(({ product }) => products({ id: product.id }).delete()),
      ]);
      expect(copy.error).toBeNull();
      for (const { error } of deleted) {
        expect(error).toBeNull();
      }
    }
    await expectNoDrift(testDb);
  });

  test("sells a store in the currency of its prices only", async () => {
    const [dollars, store] = await Promise.all([
      createStore({ currency: "USD" }),
      createStore(),
    ]);
    expect(store).toMatchObject({ currency: "EUR" });
    const refused = await Promise.all([
      stores({ storeId: store.id }).patch({ currency: "USD" }),
      stores({ storeId: store.id }).patch({
        prices: { shareWith: dollars.id },
      }),
      stores({ storeId: store.id }).patch({
        currency: "USD",
        prices: { copyFrom: spiceWorldStoreId },
      }),
      stores.post({
        name: `Shop ${randomLowerString(8)}`,
        handle: `shop-${randomLowerString(10)}`,
        locales: [LOCALE],
        defaultLocale: LOCALE,
        currency: "GBP",
        prices: { copyFrom: spiceWorldStoreId },
      }),
    ]);
    for (const { error } of refused) {
      expect(error).toMatchObject({
        status: 409,
        value: { code: "STORE_CURRENCY_MISMATCH" },
      });
    }

    const { data: moved, error } = await stores({ storeId: store.id }).patch({
      currency: "USD",
      prices: { shareWith: dollars.id },
    });
    expect(error).toBeNull();
    expect(moved).toMatchObject({
      currency: "USD",
      sharesPricesWith: [dollars.id],
    });

    const { data: alone, error: emptied } = await stores({
      storeId: dollars.id,
    }).patch({ currency: "CHF", prices: {} });
    expect(emptied).toBeNull();
    expect(alone).toMatchObject({ currency: "CHF", sharesPricesWith: [] });
    await expectNoDrift(testDb);
  });

  test("shows each store its own prices, and follows a change of prices", async () => {
    const base = await createStore();
    const pro = await createStore();
    const [{ product, variant }, store] = await Promise.all([
      createProduct([
        { storeId: base.id, amount: 500 },
        { storeId: pro.id, amount: 400 },
      ]),
      createStore({ prices: { shareWith: base.id } }),
    ]);
    const name = product.translations[LOCALE]?.name ?? "";

    expect(await shelf(store.id, name)).toMatchObject([
      { id: product.id, priceMin: 500, priceMax: 500 },
    ]);
    const { data: retail } = await anyone
      .stores({ storeId: store.id })
      .products({ id: product.id })
      .get(query);
    expect(retail).toMatchObject({
      priceMin: 500,
      variants: [{ id: variant.id, price: 500, currency: "EUR" }],
    });

    const { error } = await stores({ storeId: store.id }).patch({
      prices: { shareWith: pro.id },
    });
    expect(error).toBeNull();
    expect(await shelf(store.id, name)).toMatchObject([
      { id: product.id, priceMin: 400, priceMax: 400 },
    ]);
    expect(await shelf(base.id, name)).toMatchObject([
      { id: product.id, priceMin: 500 },
    ]);

    const { error: emptied } = await stores({ storeId: store.id }).patch({
      prices: {},
    });
    expect(emptied).toBeNull();
    expect(await shelf(store.id, name)).toEqual([]);
    await expectNoDrift(testDb);
  });

  test("prices the admin product list as a chosen store sells it", async () => {
    const [store, pro, other] = await Promise.all([
      createStore(),
      createStore(),
      createMember(testDb),
    ]);
    const [cheap, dear, unsold] = await Promise.all([
      createProduct([{ storeId: store.id, amount: 300 }]),
      createProduct([{ storeId: store.id, amount: 900 }]),
      createProduct([{ storeId: pro.id, amount: 100 }]),
    ]);
    const ids = [cheap, dear, unsold].map(({ product }) => product.id);
    const listed = async (
      extra: Pick<ProductModel.getQuery, "storeId" | "sortBy" | "sortDir">,
    ) => {
      const { data, error } = await products.get({
        query: { locale: LOCALE, ids, ...extra },
      });
      expect(error).toBeNull();
      return data?.map(({ id, priceMin, priceMax }) => ({
        id,
        priceMin,
        priceMax,
      }));
    };

    expect(
      await listed({ storeId: store.id, sortBy: "priceMin", sortDir: "asc" }),
    ).toEqual([
      { id: cheap.product.id, priceMin: 300, priceMax: 300 },
      { id: dear.product.id, priceMin: 900, priceMax: 900 },
      { id: unsold.product.id, priceMin: null, priceMax: null },
    ]);
    expect(
      (
        await listed({
          storeId: store.id,
          sortBy: "priceMax",
          sortDir: "desc",
        })
      )?.map(({ id }) => id),
    ).toEqual([dear.product.id, cheap.product.id, unsold.product.id]);
    expect(
      (await listed({ sortBy: "updatedAt" }))?.map(({ priceMin, priceMax }) => [
        priceMin,
        priceMax,
      ]),
    ).toEqual([
      [null, null],
      [null, null],
      [null, null],
    ]);

    const { error: unsorted } = await products.get({
      query: { locale: LOCALE, sortBy: "priceMin" },
    });
    expect(unsorted?.status).toBe(422);
    expect(unsorted?.value).toMatchObject({ code: "PRICE_SORT_WITHOUT_STORE" });

    const theirStore = await createShop(other.cookie);
    const { error: foreign } = await products.get({
      query: { locale: LOCALE, storeId: theirStore.id },
    });
    expect(foreign?.status).toBe(422);
    expect(foreign?.value).toMatchObject({
      code: "STORE_NOT_FOUND",
      field: "storeId",
      ids: [theirStore.id],
    });
  });

  test("knows what a pack's contents cost apart only in the stores that price every slot", async () => {
    const store = await createStore();
    const [{ variant: priced }, { variant: unpriced }] = await Promise.all([
      createProduct([
        { storeId: spiceWorldStoreId, amount: 400 },
        { storeId: store.id, amount: 300 },
      ]),
      createProduct([{ storeId: spiceWorldStoreId, amount: 700 }]),
    ]);
    const { data: pack, error } = await products.post({
      kind: "BUNDLE",
      translations: translated(`coffret ${randomLowerString(8)}`),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(image) }],
      variants: [
        {
          prices: [
            { storeId: spiceWorldStoreId, amount: 1000 },
            { storeId: store.id, amount: 900 },
          ],
          names: named("duo"),
          slots: [
            { quantity: 2, options: [{ variantId: priced.id }] },
            { quantity: 1, options: [{ variantId: unpriced.id }] },
          ],
        },
      ],
    });
    expect(error).toBeNull();
    expectDefined(pack);
    expect(pack.variants[0]).toMatchObject({
      prices: { [spiceWorldStoreId]: 1000, [store.id]: 900 },
      value: { [spiceWorldStoreId]: 2 * 400 + 700 },
    });
    const [variant] = pack.variants;
    expect(
      variant && "value" in variant ? Object.keys(variant.value) : [],
    ).toEqual([spiceWorldStoreId]);

    const [{ data: retail }, { data: trade }] = await Promise.all([
      anyone
        .stores({ storeId: spiceWorldStoreId })
        .products({ id: pack.id })
        .get(query),
      anyone.stores({ storeId: store.id }).products({ id: pack.id }).get(query),
    ]);
    expect(retail).toMatchObject({
      variants: [{ price: 1000, fromPrice: 1000, value: 1500 }],
    });
    expect(trade).toMatchObject({
      variants: [{ price: 900, fromPrice: 900, value: null }],
    });
  });

  test("lists every new product in every store opened to share its prices, whichever commits first", async () => {
    const base = await createStore();
    const created = await Promise.all(
      Array.from({ length: 16 }, (_, index) =>
        index % 4 === 0
          ? createStore({ prices: { shareWith: base.id } })
          : createProduct([{ storeId: base.id, amount: 100 + index }]),
      ),
    );
    const shops = created.flatMap((made) => ("handle" in made ? [made] : []));
    const items = created.flatMap((made) =>
      "product" in made ? [made.product] : [],
    );
    const amounts = Array.from({ length: 16 }, (_, index) => index)
      .filter((index) => index % 4)
      .map((index) => 100 + index);
    const shelves = await Promise.all(
      shops.map((shop) =>
        products.get({
          query: {
            locale: LOCALE,
            storeId: shop.id,
            ids: items.map(({ id }) => id),
            take: items.length,
            sortBy: "priceMin",
          },
        }),
      ),
    );
    for (const { data } of shelves) {
      expect(data?.map(({ priceMin }) => priceMin)).toEqual(amounts);
    }
    await expectNoDrift(testDb);
  });

  test("lists every new product in every store that changes its prices, whichever commits first", async () => {
    const [base, ...others] = await Promise.all(
      Array.from({ length: 5 }, () => createStore()),
    );
    expectDefined(base);
    await Promise.all(
      Array.from({ length: 16 }, (_, index) => {
        const store = others[index % 4];
        expectDefined(store);
        return index % 4 === 0
          ? stores({ storeId: store.id }).patch({
              prices: { shareWith: base.id },
            })
          : createProduct([{ storeId: base.id, amount: 100 + index }]);
      }),
    );
    await expectNoDrift(testDb);
  });

  test("links a product's page only to the packs its store sells", async () => {
    const store = await createStore();
    const { product, variant } = await createProduct([
      { storeId: spiceWorldStoreId, amount: 400 },
      { storeId: store.id, amount: 300 },
    ]);
    const { data: pack, error } = await products.post({
      kind: "BUNDLE",
      translations: translated(`coffret ${randomLowerString(8)}`),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(image) }],
      variants: [
        {
          prices: [{ storeId: spiceWorldStoreId, amount: 700 }],
          names: named("duo"),
          slots: [{ quantity: 2, options: [{ variantId: variant.id }] }],
        },
      ],
    });
    expect(error).toBeNull();
    expectDefined(pack);

    const [{ data: retail }, { data: trade }] = await Promise.all([
      anyone
        .stores({ storeId: spiceWorldStoreId })
        .products({ id: product.id })
        .get(query),
      anyone
        .stores({ storeId: store.id })
        .products({ id: product.id })
        .get(query),
    ]);
    expect(retail).toMatchObject({ bundles: [{ id: pack.id }] });
    expect(trade).toMatchObject({
      bundles: [],
      variants: [{ id: variant.id, price: 300 }],
    });
  });

  test("quotes, checks out and records an order in its store's currency", async () => {
    const store = await createStore({ currency: "USD" });
    const { variant } = await createProduct([
      { storeId: spiceWorldStoreId, amount: 500 },
      { storeId: store.id, amount: 700 },
    ]);
    const host = `shop-${randomLowerString(10)}.example.com`;
    await serveDomains(testDb, store.id, { add: [host] });
    const { data: hosted } = await anyone.stores.host({ host }).get();
    expect(hosted).toMatchObject({ id: store.id, currency: "USD" });

    const headers = {
      cookie: await createSessionCookie(testDb, "customer"),
      [PUBLIC_ORIGIN_HEADER]: originOf(host),
    };
    const items = [{ variantId: variant.id, quantity: 1 }];
    const { data: cart, error } = await treaty(cartRouter, { headers })
      .stores({ storeId: store.id })
      .cart.patch({ items: { add: items } }, query);
    expect(error).toBeNull();
    expect(cart).toMatchObject({
      currency: "USD",
      lines: [{ variantId: variant.id, unitPrice: 700 }],
      subtotalAmount: 700,
    });

    const { orders } = treaty(ordersRouter, { headers });
    const order = { items, shippingAddress, locale: LOCALE };
    const euros = await orders.checkout.post({
      ...order,
      expected: { total: cart?.totalAmount ?? 0, currency: "EUR" },
    });
    expect(euros.error).toMatchObject({
      status: 409,
      value: { code: "PRICE_CHANGED" },
    });
    const { data: placed, error: refused } = await orders.checkout.post({
      ...order,
      expected: { total: cart?.totalAmount ?? 0, currency: "USD" },
    });
    expect(refused).toBeNull();
    expect(placed?.order).toMatchObject({
      storeId: store.id,
      currency: "USD",
      subtotalAmount: 700,
    });
  });

  test("never sells a variant its store does not price", async () => {
    const pro = await createStore();
    const [unpriced, delisted] = await Promise.all([
      createProduct([{ storeId: pro.id, amount: 400 }]),
      createProduct([
        { storeId: spiceWorldStoreId, amount: 500 },
        { storeId: pro.id, amount: 400 },
      ]),
    ]);
    const name = unpriced.product.translations[LOCALE]?.name ?? "";
    expect(await shelf(spiceWorldStoreId, name)).toEqual([]);
    const { error: hidden } = await anyone
      .stores({ storeId: spiceWorldStoreId })
      .products({ id: unpriced.product.id })
      .get(query);
    expect(hidden?.status).toBe(404);

    const { cart } = treaty(cartRouter, {
      headers: {
        cookie: await createSessionCookie(testDb, "customer"),
        [PUBLIC_ORIGIN_HEADER]: shopOrigin,
      },
    }).stores({ storeId: spiceWorldStoreId });
    const refused = await cart.patch(
      { items: { add: [{ variantId: unpriced.variant.id, quantity: 1 }] } },
      query,
    );
    expect(refused.error).toMatchObject({
      status: 409,
      value: { code: "VARIANT_NOT_AVAILABLE" },
    });

    const { error: added } = await cart.patch(
      { items: { add: [{ variantId: delisted.variant.id, quantity: 1 }] } },
      query,
    );
    expect(added).toBeNull();
    const { error: unlisted } = await editPrices(
      delisted.product,
      delisted.variant.id,
      { delete: [spiceWorldStoreId] },
    );
    expect(unlisted).toBeNull();
    const { data: held } = await cart.get(query);
    expect(held).toMatchObject({
      lines: [{ variantId: delisted.variant.id, issue: "UNAVAILABLE" }],
      subtotalAmount: 0,
    });

    const shopper = await createShopper(testDb);
    const results = await Promise.all(
      [unpriced, delisted].map(({ variant }) =>
        shopper.orders.checkout.post({
          items: [{ variantId: variant.id, quantity: 1 }],
          shippingAddress,
          locale: LOCALE,
        }),
      ),
    );
    for (const { error } of results) {
      expect(error).toMatchObject({
        status: 409,
        value: { code: "VARIANT_NOT_AVAILABLE" },
      });
    }
  });
  test("lets one of two stores leaving a shared list drop the only prices of a published product", async () => {
    for (const _ of [1, 2, 3]) {
      // biome-ignore lint/performance/noAwaitInLoops: each round races two stores leaving the list they share
      const first = await createStore();
      const second = await createStore({ prices: { shareWith: first.id } });
      const { product } = await createProduct([
        { storeId: first.id, amount: 400 },
      ]);
      const outcomes = await Promise.all(
        [first, second].map(({ id }) =>
          stores({ storeId: id }).patch({ prices: {} }),
        ),
      );
      expect(outcomes.map(({ status }) => status).toSorted()).toEqual([
        200, 409,
      ]);
      const left = await pricesOf(product.id);
      expect(Object.values(left ?? {})).toEqual([400]);
    }
    await expectNoDrift(testDb);
  });

  test("copies prices into two stores that each drop the other's copied products, without a deadlock", async () => {
    for (const _ of [1, 2, 3]) {
      // biome-ignore lint/performance/noAwaitInLoops: each round races two crossed copies on fresh stores
      const [first, second, third, fourth] = await Promise.all([
        createStore(),
        createStore(),
        createStore(),
        createStore(),
      ]);
      await createProduct([
        { storeId: second.id, amount: 400 },
        { storeId: third.id, amount: 401 },
      ]);
      await createProduct([
        { storeId: first.id, amount: 500 },
        { storeId: fourth.id, amount: 501 },
      ]);
      const outcomes = await Promise.all([
        stores({ storeId: first.id }).patch({
          prices: { copyFrom: third.id },
        }),
        stores({ storeId: second.id }).patch({
          prices: { copyFrom: fourth.id },
        }),
      ]);
      expect(outcomes.map(({ error }) => error)).toEqual([null, null]);
    }
    await expectNoDrift(testDb);
  });

  test("copies different prices into two stores at once, without a deadlock", async () => {
    for (const _ of [1, 2, 3]) {
      // biome-ignore lint/performance/noAwaitInLoops: each round races two copies on fresh stores
      const [first, second, third, fourth] = await Promise.all([
        createStore(),
        createStore(),
        createStore(),
        createStore(),
      ]);
      await createProduct([{ storeId: third.id, amount: 400 }]);
      await createProduct([{ storeId: fourth.id, amount: 500 }]);
      const outcomes = await Promise.all([
        stores({ storeId: first.id }).patch({
          prices: { copyFrom: third.id },
        }),
        stores({ storeId: second.id }).patch({
          prices: { copyFrom: fourth.id },
        }),
      ]);
      expect(outcomes.map(({ error }) => error)).toEqual([null, null]);
    }
    await expectNoDrift(testDb);
  });

  test("keeps the only prices of a published product when its store changes them", async () => {
    const [own, other] = await Promise.all([createStore(), createStore()]);
    const { product, variant } = await createProduct([
      { storeId: own.id, amount: 400 },
    ]);
    const kept = await stores({ storeId: own.id }).patch({ prices: {} });
    expect(kept.error).toMatchObject({
      status: 409,
      value: {
        code: "STORE_PRICES_SELL_PUBLISHED",
        count: 1,
        ids: [product.id],
      },
    });

    const { error: repriced } = await editPrices(product, variant.id, {
      create: [{ storeId: other.id, amount: 500 }],
    });
    expect(repriced).toBeNull();
    const { error } = await stores({ storeId: own.id }).patch({ prices: {} });
    expect(error).toBeNull();
    expect(await pricesOf(product.id)).toEqual({ [other.id]: 500 });
    await expectNoDrift(testDb);
  });

  test("lets one of two stores drop the last prices of a published product", async () => {
    const [first, second] = await Promise.all([createStore(), createStore()]);
    const { product } = await createProduct([
      { storeId: first.id, amount: 400 },
      { storeId: second.id, amount: 500 },
    ]);
    const outcomes = await Promise.all(
      [first, second].map(({ id }) =>
        stores({ storeId: id }).patch({ prices: {} }),
      ),
    );
    expect(outcomes.map(({ status }) => status).toSorted()).toEqual([200, 409]);
    const { data: left } = await products({ id: product.id }).get(query);
    expectSingle(left);
    expect(Object.values(left.variants[0]?.prices ?? {})).toHaveLength(1);
    expect(left.version).toBe(product.version + 1);
    const stale = await products({ id: product.id }).patch(
      { status: "DRAFT" },
      { headers: { "x-version": product.version } },
    );
    expect(stale.error).toMatchObject({
      status: 409,
      value: { code: "VERSION_CONFLICT" },
    });
    await expectNoDrift(testDb);
  });

  test("waits for a store dropping its prices before it locks a product to sell alone", async () => {
    const [store, category] = await Promise.all([
      createStore(),
      createTestCategory({ testDb }),
    ]);
    const { data: product, error } = await products.post({
      translations: translated(`cumin ${randomLowerString(8)}`),
      status: "DRAFT",
      categoryId: category.id,
      images: [{ position: 0, file: file(image) }],
      ...ownStock([
        {
          prices: [{ storeId: store.id, amount: 400 }],
          inventory: { quantity: 10 },
          attributeValueIds: [],
          bundleOnly: true,
        },
      ]),
    });
    expect(error).toBeNull();
    expectSingle(product);
    const [variant] = product.variants;
    expectDefined(variant);
    const priceListId = await shopPriceListId(testDb, store.id);
    const patched = await runBlocked(
      testDb,
      async (tx) => {
        await tx
          .select({ id: storeTable.id })
          .from(storeTable)
          .where(eq(storeTable.id, store.id))
          .for("no key update");
        await tx
          .select({ id: priceListTable.id })
          .from(priceListTable)
          .where(eq(priceListTable.id, priceListId))
          .for("update");
      },
      () =>
        products({ id: product.id }).patch(
          { variants: { update: [{ id: variant.id, bundleOnly: false }] } },
          { headers: { "x-version": product.version } },
        ),
      (tx) =>
        tx
          .select({ id: productTable.id })
          .from(productTable)
          .where(eq(productTable.id, product.id))
          .for("no key update"),
    );
    expect(patched.error).toBeNull();
    const dropped = await stores({ storeId: store.id }).patch({ prices: {} });
    expect(dropped.error).toBeNull();
    expect(await pricesOf(product.id)).toEqual({});
    await expectNoDrift(testDb);
  });

  test("creates a variant no store prices: no store sells it and it cannot be published", async () => {
    const category = await createTestCategory({ testDb });
    const name = `cumin ${randomLowerString(8)}`;
    const draft = {
      translations: translated(name),
      categoryId: category.id,
      images: [{ position: 0, file: file(image) }],
      ...ownStock([
        { prices: [], inventory: { quantity: 10 }, attributeValueIds: [] },
      ]),
    };
    const published = await products.post({ ...draft, status: "PUBLISHED" });
    expect(published.error).toMatchObject({
      status: 400,
      value: { code: "PUBLISH_PRICE_REQUIRED" },
    });
    const { data, error } = await products.post({ ...draft, status: "DRAFT" });
    expect(error).toBeNull();
    expectSingle(data);
    expect(data.variants[0]?.prices).toEqual({});
    expect(await shelf(spiceWorldStoreId, name)).toEqual([]);
    const { data: listed } = await products.get({
      query: { locale: LOCALE, storeId: spiceWorldStoreId, ids: [data.id] },
    });
    expect(listed).toMatchObject([{ id: data.id, priceMin: null }]);
    await expectNoDrift(testDb);
  });

  test("drops a store's prices while its products sell and change, and leaves no row for them", async () => {
    const own = await createStore();
    const made = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        createProduct([
          { storeId: spiceWorldStoreId, amount: 500 + index },
          { storeId: own.id, amount: 400 + index },
        ]),
      ),
    );
    const shoppers = await Promise.all(made.map(() => createShopper(testDb)));
    const [emptied, ...outcomes] = await Promise.all([
      stores({ storeId: own.id }).patch({ prices: {} }),
      ...made.map(({ variant }, index) =>
        shoppers[index]?.orders.checkout.post({
          items: [{ variantId: variant.id, quantity: 10 }],
          shippingAddress,
          locale: LOCALE,
        }),
      ),
      ...made.map(({ product, variant }) =>
        editPrices(product, variant.id, {
          update: [{ storeId: own.id, amount: 900 }],
        }),
      ),
    ]);
    expect(emptied.error).toBeNull();
    expect(
      outcomes.map((outcome) => outcome?.status).filter((code) => code === 500),
    ).toEqual([]);
    const { data: after } = await products.get({
      query: {
        locale: LOCALE,
        storeId: spiceWorldStoreId,
        ids: made.map(({ product }) => product.id),
        take: made.length,
        sortBy: "priceMin",
      },
    });
    expect(after?.map(({ priceMin }) => priceMin)).toEqual(
      made.map((_, index) => 500 + index),
    );
    await expectNoDrift(testDb);
  });

  test("refuses a pack surcharge when the pack is priced in two currencies", async () => {
    const dollars = await createStore({ currency: "USD" });
    const [{ variant: salt }, { variant: pepper }] = await Promise.all([
      createProduct([{ storeId: spiceWorldStoreId, amount: 400 }]),
      createProduct([{ storeId: spiceWorldStoreId, amount: 600 }]),
    ]);
    const pack = (prices: PriceListModel.priceEntry[]) =>
      products.post({
        kind: "BUNDLE",
        translations: translated(`duo ${randomLowerString(8)}`),
        status: "DRAFT",
        images: [{ position: 0, file: file(image) }],
        variants: [
          {
            prices,
            names: named("duo"),
            slots: [
              {
                quantity: 1,
                options: [
                  { variantId: salt.id },
                  { variantId: pepper.id, priceDelta: 200 },
                ],
              },
            ],
          },
        ],
      });
    const mixed = await pack([
      { storeId: spiceWorldStoreId, amount: 1000 },
      { storeId: dollars.id, amount: 1200 },
    ]);
    expect(mixed.error).toMatchObject({
      status: 400,
      value: { code: "INVALID_BUNDLE", field: "variants" },
    });

    const { data: euros, error } = await pack([
      { storeId: spiceWorldStoreId, amount: 1000 },
    ]);
    expect(error).toBeNull();
    expectDefined(euros);
    const [variant] = euros.variants;
    expectDefined(variant);
    const added = await products({ id: euros.id }).patch(
      {
        variants: {
          update: [
            {
              id: variant.id,
              prices: { create: [{ storeId: dollars.id, amount: 1200 }] },
            },
          ],
        },
      },
      { headers: { "x-version": euros.version } },
    );
    expect(added.error).toMatchObject({
      status: 400,
      value: { code: "INVALID_BUNDLE", field: "variants" },
    });
    await expectNoDrift(testDb);
  });

  test("re-checks a pack surcharge's currencies under the write lock", async () => {
    const [euros, other, dollars] = await Promise.all([
      createStore(),
      createStore(),
      createStore({ currency: "USD" }),
    ]);
    const { variant } = await createProduct([
      { storeId: spiceWorldStoreId, amount: 400 },
    ]);
    const [usdList] = await testDb.db
      .select({ priceListId: storeTable.priceListId })
      .from(storeTable)
      .where(eq(storeTable.id, dollars.id));
    const [eurStore] = await testDb.db
      .select({ priceListId: storeTable.priceListId })
      .from(storeTable)
      .where(eq(storeTable.id, euros.id));
    expectDefined(usdList);
    expectDefined(eurStore);
    const outcome = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: storeTable.id })
          .from(storeTable)
          .where(eq(storeTable.id, euros.id))
          .for("update"),
      () =>
        products.post({
          kind: "BUNDLE",
          translations: translated(`duo ${randomLowerString(8)}`),
          status: "DRAFT",
          images: [{ position: 0, file: file(image) }],
          variants: [
            {
              prices: [
                { storeId: euros.id, amount: 1000 },
                { storeId: other.id, amount: 1100 },
              ],
              names: named("duo"),
              slots: [
                {
                  quantity: 1,
                  options: [{ variantId: variant.id, priceDelta: 200 }],
                },
              ],
            },
          ],
        }),
      async (tx) => {
        await tx
          .update(storeTable)
          .set({ currency: "USD", priceListId: usdList.priceListId })
          .where(eq(storeTable.id, euros.id));
        await tx
          .delete(priceListTable)
          .where(eq(priceListTable.id, eurStore.priceListId));
      },
    );
    expect(outcome.error).toMatchObject({
      status: 400,
      value: { code: "INVALID_BUNDLE", field: "variants" },
    });
    await expectNoDrift(testDb);
  });

  test("re-checks the currencies of every store a pack is priced in when an edit adds a surcharge", async () => {
    const [euros, other, dollars, { variant: salt }, { variant: pepper }] =
      await Promise.all([
        createStore(),
        createStore(),
        createStore({ currency: "USD" }),
        createProduct([{ storeId: spiceWorldStoreId, amount: 400 }]),
        createProduct([{ storeId: spiceWorldStoreId, amount: 600 }]),
      ]);
    const { data: pack, error } = await products.post({
      kind: "BUNDLE",
      translations: translated(`duo ${randomLowerString(8)}`),
      status: "DRAFT",
      images: [{ position: 0, file: file(image) }],
      variants: [
        {
          prices: [
            { storeId: euros.id, amount: 1000 },
            { storeId: other.id, amount: 1100 },
          ],
          names: named("duo"),
          slots: [{ quantity: 1, options: [{ variantId: salt.id }] }],
        },
      ],
    });
    expect(error).toBeNull();
    expectDefined(pack);
    const [variant] = pack.variants;
    expectDefined(variant);
    const [euroList, dollarList] = await Promise.all([
      shopPriceListId(testDb, euros.id),
      shopPriceListId(testDb, dollars.id),
    ]);
    const outcome = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: storeTable.id })
          .from(storeTable)
          .where(eq(storeTable.id, euros.id))
          .for("update"),
      () =>
        products({ id: pack.id }).patch(
          {
            variants: {
              update: [
                {
                  id: variant.id,
                  slots: {
                    create: [
                      {
                        quantity: 1,
                        options: [{ variantId: pepper.id, priceDelta: 200 }],
                      },
                    ],
                  },
                },
              ],
            },
          },
          { headers: { "x-version": pack.version } },
        ),
      async (tx) => {
        await tx
          .update(storeTable)
          .set({ currency: "USD", priceListId: dollarList })
          .where(eq(storeTable.id, euros.id));
        await tx.delete(priceListTable).where(eq(priceListTable.id, euroList));
      },
    );
    expect(outcome.error).toMatchObject({
      status: 400,
      value: { code: "INVALID_BUNDLE", field: "variants" },
    });
  });

  test("copies prices and removes a product in one call, and puts one back while dropping them", async () => {
    const [source, store] = await Promise.all([createStore(), createStore()]);
    const [kept, removed] = await Promise.all(
      [500, 700].map((amount) =>
        createProduct([
          { storeId: spiceWorldStoreId, amount },
          { storeId: source.id, amount },
        ]),
      ),
    );
    expectDefined(kept);
    expectDefined(removed);
    const copied = await stores({ storeId: store.id }).patch({
      prices: { copyFrom: source.id },
      products: { remove: [removed.product.id] },
    });
    expect(copied.error).toBeNull();
    expect(copied.data).toMatchObject({ exceptions: 1 });
    const sold = async () => {
      const { data, error } = await anyone
        .stores({ storeId: store.id })
        .products.get({ query: { locale: LOCALE } });
      expect(error).toBeNull();
      return data?.map(({ id, priceMin }) => ({ id, priceMin }));
    };
    expect(await sold()).toEqual([{ id: kept.product.id, priceMin: 500 }]);
    expect(await pricesOf(removed.product.id)).toMatchObject({
      [store.id]: 700,
    });
    const dropped = await stores({ storeId: store.id }).patch({
      prices: {},
      products: { add: [removed.product.id] },
    });
    expect(dropped.error).toBeNull();
    expect(dropped.data).toMatchObject({ exceptions: 0 });
    expect(await sold()).toEqual([]);
  });

  test("rolls back a copy when a product gets its first price in the source list meanwhile", async () => {
    const base = await createStore();
    const { product } = await createProduct([
      { storeId: base.id, amount: 500 },
    ]);
    const copy = await createStore();
    const outcome = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: productTable.id })
          .from(productTable)
          .where(eq(productTable.id, product.id))
          .for("update"),
      () =>
        stores({ storeId: copy.id }).patch({ prices: { copyFrom: base.id } }),
      async () => {
        await createProduct([{ storeId: base.id, amount: 700 }]);
      },
    );
    expect(outcome.error).toMatchObject({
      status: 409,
      value: { code: "CATALOG_BUSY" },
    });
    expect(await pricesOf(product.id)).toEqual({ [base.id]: 500 });
    await expectNoDrift(testDb);
  });

  test("serves 404 when only a draft pack prices a product in the store", async () => {
    const other = await createStore();
    const { product, variant } = await createProduct([
      { storeId: other.id, amount: 500 },
    ]);
    const { error: created } = await products.post({
      kind: "BUNDLE",
      translations: translated(`draft ${randomLowerString(8)}`),
      status: "DRAFT",
      images: [{ position: 0, file: file(image) }],
      variants: [
        {
          prices: [{ storeId: spiceWorldStoreId, amount: 900 }],
          names: named("draft box"),
          slots: [{ quantity: 1, options: [{ variantId: variant.id }] }],
        },
      ],
    });
    expect(created).toBeNull();
    const { error: hidden } = await anyone
      .stores({ storeId: spiceWorldStoreId })
      .products({ id: product.id })
      .get(query);
    expect(hidden?.status).toBe(404);
  });
});
