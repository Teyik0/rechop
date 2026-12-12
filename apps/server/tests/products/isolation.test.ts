import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { categoryRouter } from "@rechop/server/modules/categories";
import { collectionRouter } from "@rechop/server/modules/collections";
import { priceListRouter } from "@rechop/server/modules/price-lists";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";

import { spiceWorldStoreId, testDb } from "../setup";
import {
  createMember,
  expectDefined,
  expectSingle,
  file,
  inLocale,
  LOCALE,
  mockUtapi,
  named,
  ownStock,
  randomLowerString,
  translated,
} from "../utils/helper";

await mockUtapi();
const image = `${import.meta.dir}/../public/cumin.webp`;
const query = { query: { locale: LOCALE } };
const at = (version: number) => ({ headers: { "x-version": version } });

const merchant = async () => {
  const { cookie } = await createMember(testDb);
  const headers = { headers: { cookie } };
  const { data: list, error } = await treaty(priceListRouter, headers)[
    "price-lists"
  ].post({ name: "Prix EUR", currency: "EUR" });
  expect(error).toBeNull();
  expectDefined(list);
  return {
    priceListId: list.id,
    priced: (amount: number) => [{ priceListId: list.id, amount }],
    products: treaty(productsRouter, headers).products,
    categories: treaty(categoryRouter, headers).categories,
    collections: treaty(collectionRouter, headers).collections,
  };
};

type Merchant = Awaited<ReturnType<typeof merchant>>;

const category = async ({ categories }: Merchant) => {
  const { data, error } = await categories.post({
    translations: named(`épices ${randomLowerString(8)}`),
    file: file(image),
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const post = async (
  seller: Merchant,
  {
    name = `cumin ${randomLowerString(8)}`,
    sku = crypto.randomUUID(),
  }: { name?: string; sku?: string } = {},
) => {
  const { id: categoryId } = await category(seller);
  const { data, error } = await seller.products.post({
    translations: translated(name),
    status: "PUBLISHED",
    categoryId,
    ...ownStock([
      {
        prices: seller.priced(500),
        sku,
        inventory: { quantity: 5 },
        attributeValueIds: [],
      },
    ]),
    images: [{ position: 0, file: file(image) }],
  });
  expect(error).toBeNull();
  expectSingle(data);
  return data;
};

describe.concurrent("Product isolation", () => {
  test("lets two merchants use the same name, slug and SKU", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const same = { name: `paprika ${randomLowerString(8)}`, sku: "PAP-100" };
    const [own, foreign] = await Promise.all([
      post(mine, same),
      post(theirs, same),
    ]);
    expect(foreign.id).not.toBe(own.id);
    expect(inLocale(foreign.translations).slug).toBe(
      inLocale(own.translations).slug,
    );
    expect(foreign.variants[0]?.sku).toBe(own.variants[0]?.sku);
    expect(own).not.toHaveProperty("organizationId");
  });

  test("lists, counts, facets and searches only the merchant's own products", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const name = `curcuma ${randomLowerString(8)}`;
    const [own, foreign] = await Promise.all([
      post(mine, { name }),
      post(theirs, { name }),
    ]);
    const [list, count, facets, search, picked] = await Promise.all([
      mine.products.get({ query: { locale: LOCALE, name } }),
      mine.products.count.get({ query: {} }),
      mine.products.facets.get({ query: { locale: LOCALE, name } }),
      mine.products.components.get({ query: { q: name } }),
      mine.products.components.get({
        query: { ids: foreign.variants.map(({ id }) => id) },
      }),
    ]);
    expect(list.data?.map(({ id }) => id)).toEqual([own.id]);
    expect(list.data?.[0]).not.toHaveProperty("organizationId");
    expect(count.data).toBe(1);
    expect(facets.data?.status.ALL).toBe(1);
    expect(search.data?.variants.map(({ productId }) => productId)).toEqual([
      own.id,
    ]);
    expect(picked.data?.variants).toEqual([]);
  });

  test("answers 404 to another merchant's product on every route", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const foreign = await post(theirs);
    const route = mine.products({ id: foreign.id });
    const results = await Promise.all([
      route.get(query),
      route.comments.get({ query: {} }),
      route.picks({ optionId: crypto.randomUUID() }).get(query),
      mine.products
        .slug({ slug: inLocale(foreign.translations).slug })
        .get(query),
      route.patch({ status: "DRAFT" }, at(foreign.version)),
      route.delete(),
    ]);
    expect(results.map(({ status }) => status)).toEqual([
      404, 404, 404, 404, 404, 404,
    ]);
    const { data } = await theirs.products({ id: foreign.id }).get(query);
    expect(data).toEqual(foreign);
  });

  test("rejects another merchant's product in a bulk patch", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const foreign = await post(theirs);
    const { error } = await mine.products.bulk.patch({
      products: [{ id: foreign.id, version: foreign.version, status: "DRAFT" }],
    });
    expect(error).toMatchObject({
      status: 422,
      value: {
        code: "BULK_PRODUCTS_REJECTED",
        details: {
          products: [{ id: foreign.id, code: "PRODUCT_NOT_FOUND" }],
        },
      },
    });
  });

  test("rejects another merchant's category, stock and pack component in a new product", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const [foreign, own] = await Promise.all([post(theirs), category(mine)]);
    const [variant] = foreign.variants;
    const [stock] = foreign.inventories;
    expectDefined(variant);
    expectDefined(stock);
    const single = {
      translations: translated(`anis ${randomLowerString(8)}`),
      status: "DRAFT" as const,
      images: [{ position: 0, file: file(image) }],
    };
    const results = await Promise.all([
      mine.products.post({
        ...single,
        categoryId: foreign.categoryId,
        ...ownStock([
          {
            prices: mine.priced(500),
            inventory: { quantity: 1 },
            attributeValueIds: [],
          },
        ]),
      }),
      mine.products.post({
        ...single,
        categoryId: own.id,
        variants: [
          {
            prices: mine.priced(500),
            attributeValueIds: [],
            stock: [{ inventoryId: stock.id, quantityPerUnit: 1 }],
          },
        ],
      }),
      mine.products.post({
        kind: "BUNDLE",
        translations: translated(`coffret ${randomLowerString(8)}`),
        status: "DRAFT",
        images: [{ position: 0, file: file(image) }],
        variants: [
          {
            prices: mine.priced(900),
            names: named("duo"),
            slots: [{ quantity: 2, options: [{ variantId: variant.id }] }],
          },
        ],
      }),
      mine.products.post({
        ...single,
        categoryId: own.id,
        ...ownStock([
          {
            prices: theirs.priced(500),
            inventory: { quantity: 1 },
            attributeValueIds: [],
          },
        ]),
      }),
    ]);
    expect(results.map(({ error }) => error?.value)).toMatchObject([
      { code: "PRODUCT_CATEGORY_NOT_FOUND", ids: [foreign.categoryId] },
      { code: "STOCK_NOT_FOUND", ids: [stock.id] },
      { code: "BUNDLE_COMPONENT_NOT_FOUND", ids: [variant.id] },
      { code: "PRICE_LIST_NOT_FOUND", ids: [theirs.priceListId] },
    ]);
    expect(results.map(({ status }) => status)).toEqual([422, 422, 422, 422]);
  });

  test("rejects another merchant's category and collection in a patch", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const [own, foreign] = await Promise.all([post(mine), post(theirs)]);
    const { data: collection, error: refused } = await theirs.collections.post({
      handle: `c-${randomLowerString(8)}`,
      translations: named(`épices ${randomLowerString(8)}`),
    });
    expect(refused).toBeNull();
    expectDefined(collection);
    const [patched, bulk] = await Promise.all([
      mine.products({ id: own.id }).patch(
        {
          categoryId: foreign.categoryId,
          collections: { add: [collection.id] },
        },
        at(own.version),
      ),
      mine.products.bulk.patch({
        products: [
          {
            id: own.id,
            version: own.version,
            collections: { add: [collection.id] },
          },
        ],
      }),
    ]);
    expect(patched.error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            { code: "PRODUCT_CATEGORY_NOT_FOUND", ids: [foreign.categoryId] },
            { code: "PRODUCT_COLLECTION_NOT_FOUND", ids: [collection.id] },
          ],
        },
      },
    });
    expect(bulk.error).toMatchObject({
      status: 422,
      value: {
        code: "BULK_PRODUCTS_REJECTED",
        details: {
          products: [{ id: own.id, code: "PRODUCT_COLLECTION_NOT_FOUND" }],
        },
      },
    });
  });

  test("keeps another merchant's products out of the Spice World store", async () => {
    const theirs = await merchant();
    const name = `sumac ${randomLowerString(8)}`;
    const foreign = await post(theirs, { name });
    const shop = treaty(storeRouter).stores({ storeId: spiceWorldStoreId });
    const [list, byId, bySlug] = await Promise.all([
      shop.products.get({ query: { locale: LOCALE, name } }),
      shop.products({ id: foreign.id }).get(query),
      shop.products
        .slug({ slug: inLocale(foreign.translations).slug })
        .get(query),
    ]);
    expect(list.data).toEqual([]);
    expect([byId.status, bySlug.status]).toEqual([404, 404]);
  });
});
