import { describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { collectionRouter } from "@rechop/server/modules/collections";
import { productsRouter } from "@rechop/server/modules/products";
import { MAX_COMPONENT_HITS } from "@rechop/server/modules/products/model";

import { inList, priced, testDb } from "../setup";
import {
  createSessionCookie,
  createTestCategory,
  createTestStock,
  createTestVariant,
  expectDefined,
  file,
  LOCALE,
  mockUtapi,
  named,
  randomLowerString,
  translated,
} from "../utils/helper";

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const api = treaty(productsRouter, { headers });
const collectionsApi = treaty(collectionRouter, { headers });
const visitor = treaty(productsRouter);
const cumin = `${import.meta.dir}/../public/cumin.webp`;

describe.concurrent("GET /products/components", () => {
  it("finds a single product's variant by SKU, with its price, status and units left", async () => {
    const variant = await createTestVariant(testDb, {
      price: 850,
      stock: 7,
      status: "DRAFT",
    });
    expectDefined(variant.sku);

    const { data, error } = await api.products.components.get({
      query: { q: variant.sku },
    });

    expect(error).toBeNull();
    expect(data?.variants).toEqual([
      expect.objectContaining({
        variantId: variant.id,
        productId: variant.productId,
        prices: inList(850),
        productStatus: "DRAFT",
        available: 7,
        stockState: "in",
      }),
    ]);
  });

  it("finds one variant by its product's name and its attribute value", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 2,
    });
    const [small, large] = (category.attributes[0]?.values ?? []).toSorted(
      (a, b) => a.value.length - b.value.length,
    );
    expectDefined(small);
    expectDefined(large);
    const name = `spice ${randomLowerString(12)}`;
    const { data: product, error: productError } = await api.products.post({
      translations: translated(name),
      status: "PUBLISHED",
      categoryId: category.id,
      images: [{ position: 0, file: file(cumin) }],
      variants: [small, large].map(({ id }) => ({
        prices: priced(500),
        sku: id,
        attributeValueIds: [id],
        stock: null,
      })),
    });
    expect(productError).toBeNull();
    expectDefined(product);

    const { data, error } = await api.products.components.get({
      query: { q: `${name} ${large.value}` },
    });

    expect(error).toBeNull();
    expect(data?.variants).toEqual([
      expect.objectContaining({ productId: product.id, sku: large.id }),
    ]);
  });

  it("shows the cover thumbnail of a variant's product", async () => {
    const variant = await createTestVariant(testDb);
    expectDefined(variant.sku);
    const product = api.products({ id: variant.productId });
    const { data: read } = await product.get({ query: { locale: LOCALE } });
    expectDefined(read);
    const before = read;
    const { error: patchError } = await product.patch(
      { images: { create: [{ position: 0, file: file(cumin) }] } },
      { headers: { "x-version": before.version } },
    );
    expect(patchError).toBeNull();

    const { data, error } = await api.products.components.get({
      query: { q: variant.sku },
    });

    expect(error).toBeNull();
    expect(data?.variants).toEqual([
      expect.objectContaining({
        variantId: variant.id,
        productImage: expect.stringContaining("http"),
      }),
    ]);
  });

  it("leaves out the variants of archived products and of packs", async () => {
    const archived = await createTestVariant(testDb, { status: "ARCHIVED" });
    const component = await createTestVariant(testDb);
    const sku = `PACK-${randomLowerString(10).toUpperCase()}`;
    const { error: packError } = await api.products.post({
      kind: "BUNDLE",
      translations: translated(`pack ${randomLowerString(8)}`),
      status: "DRAFT",
      images: [{ position: 0, file: file(cumin) }],
      variants: [
        {
          prices: priced(900),
          sku,
          names: named("solo"),
          slots: [{ quantity: 1, options: [{ variantId: component.id }] }],
        },
      ],
    });
    expect(packError).toBeNull();
    expectDefined(archived.sku);

    const [archivedHits, packHits] = await Promise.all([
      api.products.components.get({ query: { q: archived.sku } }),
      api.products.components.get({ query: { q: sku } }),
    ]);

    expect(archivedHits.data?.variants).toEqual([]);
    expect(packHits.data?.variants).toEqual([]);
  });

  it("finds stocks and collections by name", async () => {
    const tag = randomLowerString(12);
    const stock = await createTestStock(testDb, {
      name: `gift box ${tag}`,
      onHand: 12,
    });
    const { data: collection, error: collectionError } =
      await collectionsApi.collections.post({
        handle: `boxes-${tag}`,
        translations: named(`boxes ${tag}`),
        productIds: [],
      });
    expect(collectionError).toBeNull();
    expectDefined(collection);

    const { data, error } = await api.products.components.get({
      query: { q: tag },
    });

    expect(error).toBeNull();
    expect(data?.stocks).toEqual([
      {
        inventoryId: stock.id,
        name: `gift box ${tag}`,
        owner: null,
        available: 12,
        stockState: "in",
      },
    ]);
    expect(data?.collections).toEqual([
      {
        collectionId: collection.id,
        name: { fr: `boxes ${tag}` },
        highestTaxRate: null,
      },
    ]);
  });

  it("pages through more matches than one search shows", async () => {
    const tag = randomLowerString(12);
    const stocks = await Promise.all(
      Array.from({ length: MAX_COMPONENT_HITS + 1 }, (_, index) =>
        createTestStock(testDb, {
          name: `jar ${tag} ${String(index).padStart(2, "0")}`,
          onHand: 1,
        }),
      ),
    );

    const [first, second] = await Promise.all([
      api.products.components.get({ query: { q: tag } }),
      api.products.components.get({
        query: { q: tag, skip: MAX_COMPONENT_HITS },
      }),
    ]);

    expect(first.error).toBeNull();
    expect(second.error).toBeNull();
    expect(first.data?.more).toBe(true);
    expect(second.data?.more).toBe(false);
    expect(
      [...(first.data?.stocks ?? []), ...(second.data?.stocks ?? [])].map(
        ({ inventoryId }) => inventoryId,
      ),
    ).toEqual(stocks.map(({ id }) => id));
  });

  it("reads variants, stocks and collections again by their ids", async () => {
    const tag = randomLowerString(12);
    const [variant, stock] = await Promise.all([
      createTestVariant(testDb, { price: 640, stock: 3 }),
      createTestStock(testDb, { name: `sleeve ${tag}`, onHand: 5 }),
    ]);
    const { data: collection, error: collectionError } =
      await collectionsApi.collections.post({
        handle: `sleeves-${tag}`,
        translations: named(`sleeves ${tag}`),
        productIds: [],
      });
    expect(collectionError).toBeNull();
    expectDefined(collection);

    const { data, error } = await api.products.components.get({
      query: { ids: [variant.id, stock.id, collection.id] },
    });

    expect(error).toBeNull();
    expect(data?.variants).toEqual([
      expect.objectContaining({
        variantId: variant.id,
        prices: inList(640),
        available: 3,
      }),
    ]);
    expect(data?.stocks).toEqual([
      expect.objectContaining({ inventoryId: stock.id, available: 5 }),
    ]);
    expect(data?.collections).toEqual([
      {
        collectionId: collection.id,
        name: { fr: `sleeves ${tag}` },
        highestTaxRate: null,
      },
    ]);
  });

  it("answers 422 to a query with both a search and ids", async () => {
    const { error } = await api.products.components.get({
      query: { q: "box", ids: [Bun.randomUUIDv7()] },
    });

    expect(error?.status).toBe(422);
  });

  it("is for admins only", async () => {
    const { error } = await visitor.products.components.get({
      query: { q: "box" },
    });

    expect(error?.status).toBe(401);
  });
});
