import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { cartRouter } from "@rechop/server/modules/carts";
import { ordersRouter } from "@rechop/server/modules/orders";
import { priceListRouter } from "@rechop/server/modules/price-lists";
import type * as PriceListModel from "@rechop/server/modules/price-lists/model";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { storeRouter } from "@rechop/server/modules/stores";

import {
  inList,
  spiceWorldPriceListId,
  spiceWorldStoreId,
  testDb,
} from "./setup";
import {
  createMember,
  createSessionCookie,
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
  shippingAddress,
  shopOrigin,
  translated,
} from "./utils/helper";
import { serveDomains } from "./utils/stores";

await mockUtapi();
const image = `${import.meta.dir}/public/cumin.webp`;
const query = { query: { locale: LOCALE } };
const member = { headers: { cookie: await createSessionCookie(testDb) } };
const lists = treaty(priceListRouter, member)["price-lists"];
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

const createList = async (currency: PriceListModel.currency = "EUR") => {
  const { data, error } = await lists.post({
    name: `Prix ${randomLowerString(8)}`,
    currency,
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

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

const createStore = async (priceListId: string) => {
  const handle = `shop-${randomLowerString(10)}`;
  const { data, error } = await stores.post({
    name: `Shop ${handle}`,
    handle,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    priceListId,
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const shelf = async (storeId: string, name: string) => {
  const { data, error } = await anyone
    .stores({ storeId })
    .products.get({ query: { locale: LOCALE, name } });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

describe.concurrent("Price lists", () => {
  test("creates, renames, lists and deletes a list", async () => {
    const list = await createList("USD");
    expect(list).toMatchObject({ currency: "USD", stores: [] });

    const taken = await lists.post({ name: list.name, currency: "EUR" });
    expect(taken.error).toMatchObject({
      status: 409,
      value: { code: "PRICE_LIST_NAME_TAKEN" },
    });

    const name = `Prix pro ${randomLowerString(8)}`;
    const { data: renamed, error } = await lists({
      priceListId: list.id,
    }).patch({ name });
    expect(error).toBeNull();
    expect(renamed).toMatchObject({ id: list.id, name, currency: "USD" });

    const { data: all } = await lists.get();
    expect(all?.map(({ id }) => id)).toContain(list.id);
    expect(all?.find(({ id }) => id === spiceWorldPriceListId)).toMatchObject({
      currency: "EUR",
      stores: expect.arrayContaining([spiceWorldStoreId]),
    });

    const { status } = await lists({ priceListId: list.id }).delete();
    expect(status).toBe(200);
    const gone = await lists({ priceListId: list.id }).get();
    expect(gone.error).toMatchObject({
      status: 404,
      value: { code: "PRICE_LIST_NOT_FOUND" },
    });
  });

  test("hides each merchant's lists from the others", async () => {
    const [list, other] = await Promise.all([
      createList(),
      createMember(testDb),
    ]);
    const theirs = treaty(priceListRouter, {
      headers: { cookie: other.cookie },
    })["price-lists"];
    const { data: seen } = await theirs.get();
    expect(seen?.map(({ id }) => id)).not.toContain(list.id);
    const results = await Promise.all([
      theirs({ priceListId: list.id }).get(),
      theirs({ priceListId: list.id }).patch({ name: "volé" }),
      theirs({ priceListId: list.id }).delete(),
    ]);
    expect(results.map(({ status }) => status)).toEqual([404, 404, 404]);
  });

  test("prices a variant in several lists, and edits each one through operations", async () => {
    const [pro, export_] = await Promise.all([createList(), createList("USD")]);
    const { product, variant } = await createProduct([
      { priceListId: spiceWorldPriceListId, amount: 500 },
      { priceListId: pro.id, amount: 450 },
    ]);
    expect(variant.prices).toEqual({
      [spiceWorldPriceListId]: 500,
      [pro.id]: 450,
    });

    const { data: edited, error } = await products({ id: product.id }).patch(
      {
        variants: {
          update: [
            {
              id: variant.id,
              prices: {
                create: [{ priceListId: export_.id, amount: 700 }],
                update: [{ priceListId: spiceWorldPriceListId, amount: 550 }],
                delete: [pro.id],
              },
            },
          ],
        },
      },
      { headers: { "x-version": product.version } },
    );
    expect(error).toBeNull();
    expectSingle(edited);
    expect(edited.version).toBe(product.version + 1);
    expect(edited.variants[0]?.prices).toEqual({
      [spiceWorldPriceListId]: 550,
      [export_.id]: 700,
    });

    const { data: same } = await products({ id: product.id }).patch(
      {
        variants: {
          update: [
            {
              id: variant.id,
              prices: {
                update: [{ priceListId: spiceWorldPriceListId, amount: 550 }],
              },
            },
          ],
        },
      },
      { headers: { "x-version": edited.version } },
    );
    expect(same).toMatchObject({ version: edited.version });

    const { status } = await lists({ priceListId: export_.id }).delete();
    expect(status).toBe(200);
    const { data: read } = await products({ id: product.id }).get(query);
    expectSingle(read);
    expect(read.variants[0]?.prices).toEqual(inList(550));
  });

  test("refuses an unknown or another merchant's list, and a price edit that does not match", async () => {
    const [{ product, variant }, other] = await Promise.all([
      createProduct([{ priceListId: spiceWorldPriceListId, amount: 500 }]),
      createMember(testDb),
    ]);
    const { data: foreign } = await treaty(priceListRouter, {
      headers: { cookie: other.cookie },
    })["price-lists"].post({ name: "Prix EUR", currency: "EUR" });
    expectDefined(foreign);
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
            { priceListId: spiceWorldPriceListId, amount: 500 },
            { priceListId: foreign.id, amount: 500 },
          ],
          inventory: { quantity: 1 },
          attributeValueIds: [],
        },
      ]),
    });
    expect(created.error).toMatchObject({
      status: 422,
      value: { code: "PRICE_LIST_NOT_FOUND", ids: [foreign.id] },
    });

    const rejected = await products({ id: product.id }).patch(
      {
        variants: {
          update: [
            {
              id: variant.id,
              prices: {
                create: [
                  { priceListId: foreign.id, amount: 600 },
                  { priceListId: unknown, amount: 600 },
                ],
              },
            },
          ],
          create: [
            {
              prices: [{ priceListId: unknown, amount: 900 }],
              attributeValueIds: [],
              stock: null,
            },
          ],
        },
      },
      { headers: { "x-version": product.version } },
    );
    const problems =
      rejected.error?.status === 422 &&
      rejected.error.value.code === "PATCH_REJECTED"
        ? rejected.error.value.details.problems
        : [];
    expect(problems).toEqual([
      expect.objectContaining({
        field: "prices",
        code: "PRICE_LIST_NOT_FOUND",
        ids: expect.arrayContaining([foreign.id, unknown]),
      }),
    ]);

    const [missing, twice] = await Promise.all([
      products({ id: product.id }).patch(
        {
          variants: {
            update: [
              {
                id: variant.id,
                prices: { delete: [foreign.id] },
              },
            ],
          },
        },
        { headers: { "x-version": product.version } },
      ),
      products({ id: product.id }).patch(
        {
          variants: {
            update: [
              {
                id: variant.id,
                prices: {
                  create: [{ priceListId: spiceWorldPriceListId, amount: 1 }],
                },
              },
            ],
          },
        },
        { headers: { "x-version": product.version } },
      ),
    ]);
    const missed =
      missing.error?.status === 422 &&
      missing.error.value.code === "PATCH_REJECTED"
        ? missing.error.value.details.problems
        : [];
    expect(missed).toEqual([
      expect.objectContaining({
        field: "prices",
        code: "PRICE_NOT_FOUND",
        ids: [variant.id, foreign.id],
      }),
    ]);
    expect(twice.error).toMatchObject({
      status: 409,
      value: {
        code: "PRICE_ALREADY_EXISTS",
        ids: [variant.id, spiceWorldPriceListId],
      },
    });
  });

  test("sells a store in its list's currency only", async () => {
    const [dollars, store] = await Promise.all([
      createList("USD"),
      createStore(spiceWorldPriceListId),
    ]);
    expect(store).toMatchObject({
      priceListId: spiceWorldPriceListId,
      currency: "EUR",
    });
    const mismatch = await stores({ storeId: store.id }).patch({
      priceListId: dollars.id,
    });
    expect(mismatch.error).toMatchObject({
      status: 409,
      value: { code: "STORE_CURRENCY_MISMATCH" },
    });

    const { data: moved, error } = await stores({ storeId: store.id }).patch({
      priceListId: dollars.id,
      currency: "USD",
    });
    expect(error).toBeNull();
    expect(moved).toMatchObject({ priceListId: dollars.id, currency: "USD" });

    const inUse = await lists({ priceListId: dollars.id }).delete();
    expect(inUse.error).toMatchObject({
      status: 409,
      value: { code: "PRICE_LIST_IN_USE" },
    });

    const unknown = Bun.randomUUIDv7();
    const [posted, patched] = await Promise.all([
      stores.post({
        name: `Shop ${randomLowerString(8)}`,
        handle: `shop-${randomLowerString(10)}`,
        locales: [LOCALE],
        defaultLocale: LOCALE,
        priceListId: unknown,
      }),
      stores({ storeId: store.id }).patch({ priceListId: unknown }),
    ]);
    for (const { error: refused } of [posted, patched]) {
      expect(refused).toMatchObject({
        status: 422,
        value: { code: "PRICE_LIST_NOT_FOUND", ids: [unknown] },
      });
    }
  });

  test("shows each store the prices of its own list, and follows a change of list", async () => {
    const [pro, empty] = await Promise.all([createList(), createList()]);
    const [{ product, variant }, store] = await Promise.all([
      createProduct([
        { priceListId: spiceWorldPriceListId, amount: 500 },
        { priceListId: pro.id, amount: 400 },
      ]),
      createStore(spiceWorldPriceListId),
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
      priceListId: pro.id,
    });
    expect(error).toBeNull();
    expect(await shelf(store.id, name)).toMatchObject([
      { id: product.id, priceMin: 400, priceMax: 400 },
    ]);
    expect(await shelf(spiceWorldStoreId, name)).toMatchObject([
      { id: product.id, priceMin: 500 },
    ]);

    const { error: emptied } = await stores({ storeId: store.id }).patch({
      priceListId: empty.id,
    });
    expect(emptied).toBeNull();
    expect(await shelf(store.id, name)).toEqual([]);
    await expectNoDrift(testDb);
  });

  test("prices the admin product list as a chosen store sells it", async () => {
    const [list, pro, other] = await Promise.all([
      createList(),
      createList(),
      createMember(testDb),
    ]);
    const [cheap, dear, unsold, store] = await Promise.all([
      createProduct([{ priceListId: list.id, amount: 300 }]),
      createProduct([{ priceListId: list.id, amount: 900 }]),
      createProduct([{ priceListId: pro.id, amount: 100 }]),
      createStore(list.id),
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

    const theirs = treaty(priceListRouter, {
      headers: { cookie: other.cookie },
    })["price-lists"];
    const { data: theirList } = await theirs.post({
      name: `Prix ${randomLowerString(8)}`,
      currency: "EUR",
    });
    expectDefined(theirList);
    const handle = `shop-${randomLowerString(10)}`;
    const { data: theirStore } = await treaty(storeRouter, {
      headers: { cookie: other.cookie },
    }).stores.post({
      name: `Shop ${handle}`,
      handle,
      locales: [LOCALE],
      defaultLocale: LOCALE,
      priceListId: theirList.id,
    });
    expectDefined(theirStore);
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

  test("knows what a pack's contents cost apart only in the lists that price every slot", async () => {
    const pro = await createList();
    const [{ variant: priced }, { variant: unpriced }, store] =
      await Promise.all([
        createProduct([
          { priceListId: spiceWorldPriceListId, amount: 400 },
          { priceListId: pro.id, amount: 300 },
        ]),
        createProduct([{ priceListId: spiceWorldPriceListId, amount: 700 }]),
        createStore(pro.id),
      ]);
    const { data: pack, error } = await products.post({
      kind: "BUNDLE",
      translations: translated(`coffret ${randomLowerString(8)}`),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(image) }],
      variants: [
        {
          prices: [
            { priceListId: spiceWorldPriceListId, amount: 1000 },
            { priceListId: pro.id, amount: 900 },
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
      prices: { [spiceWorldPriceListId]: 1000, [pro.id]: 900 },
      value: { [spiceWorldPriceListId]: 2 * 400 + 700 },
    });
    const [variant] = pack.variants;
    expect(
      variant && "value" in variant ? Object.keys(variant.value) : [],
    ).toEqual([spiceWorldPriceListId]);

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

  test("lists every new product in every new store, whichever commits first", async () => {
    const list = await createList();
    const created = await Promise.all(
      Array.from({ length: 16 }, (_, index) =>
        index % 4 === 0
          ? createStore(list.id)
          : createProduct([{ priceListId: list.id, amount: 100 + index }]),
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

  test("caps an organization at fifty price lists", async () => {
    const outsider = await createMember(testDb);
    const theirs = treaty(priceListRouter, {
      headers: { cookie: outsider.cookie },
    })["price-lists"];
    const results = await Promise.all(
      Array.from({ length: 52 }, (_, index) =>
        theirs.post({ name: `Liste ${index}`, currency: "EUR" }),
      ),
    );
    expect(results.filter(({ error }) => !error)).toHaveLength(50);
    expect(
      results.flatMap(({ error }) => (error ? [error.value] : [])),
    ).toMatchObject([
      { code: "PRICE_LIST_LIMIT" },
      { code: "PRICE_LIST_LIMIT" },
    ]);
  });

  test("links a product's page only to the packs its store sells", async () => {
    const pro = await createList();
    const [{ product, variant }, store] = await Promise.all([
      createProduct([
        { priceListId: spiceWorldPriceListId, amount: 400 },
        { priceListId: pro.id, amount: 300 },
      ]),
      createStore(pro.id),
    ]);
    const { data: pack, error } = await products.post({
      kind: "BUNDLE",
      translations: translated(`coffret ${randomLowerString(8)}`),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(image) }],
      variants: [
        {
          prices: [{ priceListId: spiceWorldPriceListId, amount: 700 }],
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
    const dollars = await createList("USD");
    const [{ variant }, store] = await Promise.all([
      createProduct([
        { priceListId: spiceWorldPriceListId, amount: 500 },
        { priceListId: dollars.id, amount: 700 },
      ]),
      createStore(dollars.id),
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

  test("never sells a variant its store's list does not price", async () => {
    const pro = await createList();
    const [unpriced, delisted] = await Promise.all([
      createProduct([{ priceListId: pro.id, amount: 400 }]),
      createProduct([
        { priceListId: spiceWorldPriceListId, amount: 500 },
        { priceListId: pro.id, amount: 400 },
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
    const { error: unlisted } = await products({
      id: delisted.product.id,
    }).patch(
      {
        variants: {
          update: [
            {
              id: delisted.variant.id,
              prices: { delete: [spiceWorldPriceListId] },
            },
          ],
        },
      },
      { headers: { "x-version": delisted.product.version } },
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
  test("keeps the only list that prices a published product", async () => {
    const list = await createList();
    const { product, variant } = await createProduct([
      { priceListId: list.id, amount: 400 },
    ]);
    const kept = await lists({ priceListId: list.id }).delete();
    expect(kept.error).toMatchObject({
      status: 409,
      value: {
        code: "PRICE_LIST_SELLS_PUBLISHED",
        count: 1,
        ids: [product.id],
      },
    });

    const { error: repriced } = await products({ id: product.id }).patch(
      {
        variants: {
          update: [
            {
              id: variant.id,
              prices: {
                create: [{ priceListId: spiceWorldPriceListId, amount: 500 }],
              },
            },
          ],
        },
      },
      { headers: { "x-version": product.version } },
    );
    expect(repriced).toBeNull();
    const { status } = await lists({ priceListId: list.id }).delete();
    expect(status).toBe(200);
    const { data: left } = await products({ id: product.id }).get(query);
    expectSingle(left);
    expect(left.variants[0]?.prices).toEqual(inList(500));
    await expectNoDrift(testDb);
  });

  test("lets one of two deletes take the last lists that price a published product", async () => {
    const [first, second] = await Promise.all([createList(), createList()]);
    const { product } = await createProduct([
      { priceListId: first.id, amount: 400 },
      { priceListId: second.id, amount: 500 },
    ]);
    const outcomes = await Promise.all(
      [first, second].map(({ id }) => lists({ priceListId: id }).delete()),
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

  test("sells a pack-only variant alone while its list is deleted, without a deadlock", async () => {
    const category = await createTestCategory({ testDb });
    const made = await Promise.all(
      Array.from({ length: 4 }, async () => {
        const list = await createList();
        const { data, error } = await products.post({
          translations: translated(`cumin ${randomLowerString(8)}`),
          status: "DRAFT",
          categoryId: category.id,
          images: [{ position: 0, file: file(image) }],
          ...ownStock([
            {
              prices: [{ priceListId: list.id, amount: 400 }],
              inventory: { quantity: 10 },
              attributeValueIds: [],
              bundleOnly: true,
            },
          ]),
        });
        expect(error).toBeNull();
        expectSingle(data);
        const [variant] = data.variants;
        expectDefined(variant);
        return { list, product: data, variant };
      }),
    );
    const outcomes = await Promise.all(
      made.map(({ list, product, variant }) =>
        Promise.all([
          products({ id: product.id }).patch(
            { variants: { update: [{ id: variant.id, bundleOnly: false }] } },
            { headers: { "x-version": product.version } },
          ),
          lists({ priceListId: list.id }).delete(),
        ]),
      ),
    );
    for (const [patched, removed] of outcomes) {
      expect([200, 409]).toContain(patched.status);
      expect(removed.status).toBe(200);
    }
    const after = await Promise.all(
      made.map(({ product }) => products({ id: product.id }).get(query)),
    );
    for (const { data } of after) {
      expectSingle(data);
      expect(data.variants[0]?.prices).toEqual({});
    }
    await expectNoDrift(testDb);
  });

  test("creates a variant no list prices: no store sells it and it cannot be published", async () => {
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

  test("deletes a list while its products sell and change, and leaves no row for it", async () => {
    const list = await createList();
    const made = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        createProduct([
          { priceListId: spiceWorldPriceListId, amount: 500 + index },
          { priceListId: list.id, amount: 400 + index },
        ]),
      ),
    );
    const shoppers = await Promise.all(made.map(() => createShopper(testDb)));
    const [removed, ...outcomes] = await Promise.all([
      lists({ priceListId: list.id }).delete(),
      ...made.map(({ variant }, index) =>
        shoppers[index]?.orders.checkout.post({
          items: [{ variantId: variant.id, quantity: 10 }],
          shippingAddress,
          locale: LOCALE,
        }),
      ),
      ...made.map(({ product, variant }) =>
        products({ id: product.id }).patch(
          {
            variants: {
              update: [
                {
                  id: variant.id,
                  prices: { update: [{ priceListId: list.id, amount: 900 }] },
                },
              ],
            },
          },
          { headers: { "x-version": product.version } },
        ),
      ),
    ]);
    expect(removed.status).toBe(200);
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
    const { data: gone } = await lists.get();
    expect(gone?.map(({ id }) => id)).not.toContain(list.id);
    await expectNoDrift(testDb);
  });
  test("refuses a pack surcharge when the pack is priced in two currencies", async () => {
    const dollars = await createList("USD");
    const [{ variant: salt }, { variant: pepper }] = await Promise.all([
      createProduct([{ priceListId: spiceWorldPriceListId, amount: 400 }]),
      createProduct([{ priceListId: spiceWorldPriceListId, amount: 600 }]),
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
      { priceListId: spiceWorldPriceListId, amount: 1000 },
      { priceListId: dollars.id, amount: 1200 },
    ]);
    expect(mixed.error).toMatchObject({
      status: 400,
      value: { code: "INVALID_BUNDLE", field: "variants" },
    });

    const { data: euros, error } = await pack([
      { priceListId: spiceWorldPriceListId, amount: 1000 },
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
              prices: {
                create: [{ priceListId: dollars.id, amount: 1200 }],
              },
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
});
