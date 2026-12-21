import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { cartRouter } from "@rechop/server/modules/carts";
import { collectionRouter } from "@rechop/server/modules/collections";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { storeRouter } from "@rechop/server/modules/stores";

import { priced, spiceWorldStoreId, testDb } from "../setup";
import {
  createSessionCookie,
  createShop,
  createShopper,
  createTestCategory,
  createTestStock,
  expectDefined,
  expectNoDrift,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  randomLowerString,
  shippingAddress,
  shopOrigin,
  translated,
} from "../utils/helper";

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const api = treaty(productsRouter, { headers });
const { collections } = treaty(collectionRouter, { headers });
const visitor = treaty(storeRouter).stores({ storeId: spiceWorldStoreId });
const cumin = `${import.meta.dir}/../public/cumin.webp`;

const shopper = async () =>
  treaty(cartRouter, {
    headers: {
      cookie: await createSessionCookie(testDb, "customer"),
      [PUBLIC_ORIGIN_HEADER]: shopOrigin,
    },
  });

const read = async (id: string) => {
  const { data } = await api
    .products({ id })
    .get({ query: { locale: LOCALE } });
  expectDefined(data);
  const product = data;
  if (product.kind !== "SINGLE") {
    throw new Error("Expected a single product");
  }
  return product;
};

const spice = async (
  variants: { prices: ReturnType<typeof priced> }[],
  status: ProductModel.productStatus = "PUBLISHED",
  collectionIds: string[] = [],
) => {
  const category = await createTestCategory({
    testDb,
    attributeCount: 1,
    attributeValueCount: 2,
  });
  const values = category.attributes[0]?.values ?? [];
  const { data, error } = await api.products.post({
    translations: translated(`spice ${randomLowerString(8)}`),
    status,
    categoryId: category.id,
    collectionIds,
    images: [{ position: 0, file: file(cumin) }],
    inventories: [
      { ref: "jar", name: "jar", dimension: "COUNT", quantity: 50 },
    ],
    variants: variants.map((variant, index) => ({
      ...variant,
      attributeValueIds: [values[index]?.id ?? ""],
      stock: [{ ref: "jar", quantityPerUnit: 1 }],
    })),
  });
  expect(error).toBeNull();
  expectDefined(data);
  return { category, product: await read(data.id) };
};

const patched = (
  product: ProductModel.singleResult,
  body: ProductModel.patchBody,
) =>
  api
    .products({ id: product.id })
    .patch(body, { headers: { "x-version": product.version } });

const unprice = (...ids: string[]) => ({
  variants: {
    update: ids.map((id) => ({ id, prices: { delete: [spiceWorldStoreId] } })),
  },
});

const pack = async (
  variantIds: string[],
  status: ProductModel.productStatus = "PUBLISHED",
  prices = priced(1500),
  more: ProductModel.bundleVariantCreate["slots"] = [],
) => {
  const { data, error } = await api.products.post({
    kind: "BUNDLE",
    translations: translated(`pack ${randomLowerString(8)}`),
    status,
    images: [{ position: 0, file: file(cumin) }],
    variants: [
      {
        prices,
        names: named("gift box"),
        slots: [
          ...variantIds.map((variantId) => ({
            quantity: 1,
            options: [{ variantId }],
          })),
          ...more,
        ],
      },
    ],
  });
  expect(error).toBeNull();
  expectDefined(data);
  const [variant] = data.variants;
  expectDefined(variant);
  return { ...data, variant };
};

const shopList = async (categoryId: string) => {
  const { data, error } = await visitor.products.get({
    query: { locale: LOCALE, categories: [categoryId] },
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const variantsOf = ({
  variants: [small, large],
}: ProductModel.singleResult) => {
  expectDefined(small);
  expectDefined(large);
  return [small, large] as const;
};

describe.concurrent("Variants sold only inside packs", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  it("leaves a variant without a price out of the store, and sells it in a pack", async () => {
    const { category, product } = await spice([
      { prices: [] },
      { prices: priced(900) },
    ]);
    const [small, large] = variantsOf(product);
    const [listed] = await shopList(category.id);
    expect(listed).toMatchObject({ id: product.id, priceMin: 900 });
    const { data: shown } = await visitor
      .products({ id: product.id })
      .get({ query: { locale: LOCALE } });
    expect(shown?.variants.map(({ id }) => id)).toEqual([large.id]);

    const box = await pack([small.id, large.id]);
    const { data: withPack } = await visitor
      .products({ id: product.id })
      .get({ query: { locale: LOCALE } });
    expect(withPack).toMatchObject({ bundles: [{ id: box.id }] });

    const cart = await shopper();
    const inStore = cart.stores({ storeId: spiceWorldStoreId }).cart;
    const query = { query: { locale: LOCALE } };
    const alone = await inStore.patch(
      { items: { add: [{ variantId: small.id, quantity: 1 }] } },
      query,
    );
    expect(alone.error).toMatchObject({
      status: 409,
      value: { code: "VARIANT_NOT_AVAILABLE" },
    });
    const { data: added, error } = await inStore.patch(
      { items: { add: [{ variantId: box.variant.id, quantity: 1 }] } },
      query,
    );
    expect(error).toBeNull();
    expect(added?.lines).toMatchObject([
      { variantId: box.variant.id, unitPrice: 1500, issue: null },
    ]);
    await expectNoDrift(testDb);
  });

  it("splits a pack's price with the average price of its items for the one its store does not price", async () => {
    const { product } = await spice([{ prices: [] }, { prices: priced(900) }]);
    const [small, large] = variantsOf(product);
    const { product: other } = await spice([{ prices: priced(300) }]);
    const [cheap] = other.variants;
    expectDefined(cheap);
    const box = await pack([small.id, large.id, cheap.id]);
    const buyer = await createShopper(testDb);
    const { data: order, error } = await buyer.order({
      items: [{ variantId: box.variant.id, quantity: 2 }],
      shippingAddress,
      locale: LOCALE,
    });
    expect(error).toBeNull();
    expectDefined(order);
    const [line] = order.order.items;
    expect(line?.totalPrice).toBe(3000);
    expect(
      line?.children.map(({ variantId, unitPrice, allocatedAmount }) => ({
        variantId,
        unitPrice,
        allocatedAmount,
      })),
    ).toEqual([
      { variantId: small.id, unitPrice: 0, allocatedAmount: 1000 },
      { variantId: large.id, unitPrice: 900, allocatedAmount: 1500 },
      { variantId: cheap.id, unitPrice: 300, allocatedAmount: 500 },
    ]);
    await expectNoDrift(testDb);
  });

  it.each([
    ["prices none of its items", []],
    ["gives away the only item it prices", priced(0)],
  ])(
    "splits a pack by quantity, its box aside, when its store %s",
    async (_, prices) => {
      const { product } = await spice([{ prices: [] }, { prices }], "DRAFT");
      const [small, large] = variantsOf(product);
      const box = await createTestStock(testDb, { onHand: 5 });
      const draft = await pack([large.id], "DRAFT", priced(1500), [
        { quantity: 2, options: [{ variantId: small.id }] },
        { quantity: 1, options: [{ inventoryId: box.id }] },
      ]);
      const published = await patched(product, { status: "PUBLISHED" });
      expect(published.error).toBeNull();
      const { error: sold } = await api
        .products({ id: draft.id })
        .patch(
          { status: "PUBLISHED" },
          { headers: { "x-version": draft.version } },
        );
      expect(sold).toBeNull();
      const buyer = await createShopper(testDb);
      const { data: order, error } = await buyer.order({
        items: [{ variantId: draft.variant.id, quantity: 1 }],
        shippingAddress,
        locale: LOCALE,
      });
      expect(error).toBeNull();
      expectDefined(order);
      expect(
        order.order.items[0]?.children.map(
          ({ allocatedAmount }) => allocatedAmount,
        ),
      ).toEqual([500, 1000, 0]);
      await expectNoDrift(testDb);
    },
  );

  it("publishes a product without a price only once a pack holds it", async () => {
    const { category, product } = await spice([{ prices: [] }], "DRAFT");
    const [variant] = product.variants;
    expectDefined(variant);
    const publish = { status: "PUBLISHED" as const };
    const refused = await patched(product, publish);
    expect(refused.error).toMatchObject({
      status: 400,
      value: { code: "PUBLISH_PRICE_REQUIRED" },
    });
    const bulk = () =>
      api.products.bulk.patch({
        products: [{ id: product.id, version: product.version, ...publish }],
      });
    expect((await bulk()).error).toMatchObject({
      value: {
        details: { products: [{ code: "PUBLISH_PRICE_REQUIRED" }] },
      },
    });
    await pack([variant.id], "DRAFT");
    expect((await bulk()).error).toBeNull();
    expect(await read(product.id)).toMatchObject({ status: "PUBLISHED" });
    expect(await shopList(category.id)).toEqual([]);
    await expectNoDrift(testDb);
  });

  it("never lets an archived pack stand in for a price", async () => {
    const { product } = await spice([{ prices: [] }], "DRAFT");
    const [variant] = product.variants;
    expectDefined(variant);
    await pack([variant.id], "ARCHIVED");
    const publish = { status: "PUBLISHED" as const };
    const required = { code: "PUBLISH_PRICE_REQUIRED" };
    expect((await patched(product, publish)).error).toMatchObject({
      status: 400,
      value: required,
    });
    const draft = await pack([variant.id], "DRAFT");
    const { error: archived } = await api.products.bulk.patch({
      products: [
        { id: product.id, version: product.version, ...publish },
        { id: draft.id, version: draft.version, status: "ARCHIVED" },
      ],
    });
    expect(archived).toMatchObject({
      status: 422,
      value: {
        details: {
          products: expect.arrayContaining([
            expect.objectContaining({ id: product.id, ...required }),
          ]),
        },
      },
    });
    expect((await patched(product, publish)).error).toBeNull();
    await expectNoDrift(testDb);
  });

  it("archives a pack only while another pack not archived holds the products it lets go without a price", async () => {
    const { product } = await spice([{ prices: [] }], "DRAFT");
    const [variant] = product.variants;
    expectDefined(variant);
    const first = await pack([variant.id], "DRAFT");
    expect((await patched(product, { status: "PUBLISHED" })).error).toBeNull();
    const unpriced = {
      code: "BUNDLE_COMPONENT_UNPRICED",
      ids: [product.id],
    };
    const archive = (box: { id: string; version: number }) =>
      api
        .products({ id: box.id })
        .patch(
          { status: "ARCHIVED" },
          { headers: { "x-version": box.version } },
        );
    expect((await archive(first)).error).toMatchObject({
      status: 409,
      value: unpriced,
    });
    const bulkArchive = (
      box: { id: string; version: number },
      more: ProductModel.bulkPatchBody["products"] = [],
    ) =>
      api.products.bulk.patch({
        products: [
          { id: box.id, version: box.version, status: "ARCHIVED" },
          ...more,
        ],
      });
    expect((await bulkArchive(first)).error).toMatchObject({
      status: 422,
      value: {
        details: {
          products: [{ id: first.id, code: "BUNDLE_COMPONENT_UNPRICED" }],
        },
      },
    });

    const second = await pack([variant.id], "DRAFT");
    expect((await archive(first)).error).toBeNull();
    expect((await bulkArchive(second)).error).toMatchObject({ status: 422 });
    const published = await read(product.id);
    const { error } = await bulkArchive(second, [
      { id: product.id, version: published.version, status: "DRAFT" },
    ]);
    expect(error).toBeNull();
    expect(await read(product.id)).toMatchObject({ status: "DRAFT" });
    await expectNoDrift(testDb);
  });

  it("archives a pack offering a collection only while its products without a price stay in another pack", async () => {
    const { product } = await spice([{ prices: [] }], "DRAFT");
    const { data: collection } = await collections.post({
      handle: `picks-${randomLowerString(8)}`,
      translations: [{ locale: LOCALE, name: "picks" }],
      productIds: [product.id],
    });
    expectDefined(collection);
    const offer = await pack([], "DRAFT", priced(1500), [
      { quantity: 1, options: [{ collectionId: collection.id }] },
    ]);
    const joined = await patched(await read(product.id), {
      status: "PUBLISHED",
    });
    expect(joined.error).toBeNull();
    const { error } = await api
      .products({ id: offer.id })
      .patch(
        { status: "ARCHIVED" },
        { headers: { "x-version": offer.version } },
      );
    expect(error).toMatchObject({
      status: 409,
      value: { code: "BUNDLE_COMPONENT_UNPRICED", ids: [product.id] },
    });
    const { error: bulked } = await api.products.bulk.patch({
      products: [{ id: offer.id, version: offer.version, status: "ARCHIVED" }],
    });
    expect(bulked).toMatchObject({ status: 422 });
    await expectNoDrift(testDb);
  });

  it("archives a pack or publishes the product it lets go without a price, never both at once", async () => {
    await Promise.all(
      Array.from({ length: 4 }, async () => {
        const { product } = await spice([{ prices: [] }], "DRAFT");
        const [variant] = product.variants;
        expectDefined(variant);
        const box = await pack([variant.id], "DRAFT");
        const [published, archived] = await Promise.all([
          patched(product, { status: "PUBLISHED" }),
          api
            .products({ id: box.id })
            .patch(
              { status: "ARCHIVED" },
              { headers: { "x-version": box.version } },
            ),
        ]);
        expect([published.error, archived.error]).toContainEqual(null);
        expect([published.error, archived.error]).not.toEqual([null, null]);
      }),
    );
    await expectNoDrift(testDb);
  });

  it("takes the last price off a published product only while a pack holds it", async () => {
    const { product } = await spice([
      { prices: priced(300) },
      { prices: priced(900) },
    ]);
    const [small, large] = variantsOf(product);
    const refused = await patched(product, unprice(small.id, large.id));
    expect(refused.error).toMatchObject({
      status: 400,
      value: { code: "PUBLISH_PRICE_REQUIRED" },
    });
    await pack([small.id]);
    const { error } = await patched(
      await read(product.id),
      unprice(small.id, large.id),
    );
    expect(error).toBeNull();
    await expectNoDrift(testDb);
  });

  it("publishes a product without a price while it joins a collection a pack offers", async () => {
    const { product: member } = await spice([{ prices: priced(300) }]);
    const { data: collection } = await collections.post({
      handle: `picks-${randomLowerString(8)}`,
      translations: [{ locale: LOCALE, name: "picks" }],
      productIds: [member.id],
    });
    expectDefined(collection);
    const { error: unsent } = await api.products.post({
      kind: "BUNDLE",
      translations: translated(`pack ${randomLowerString(8)}`),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(cumin) }],
      variants: [
        {
          prices: priced(1500),
          names: named("gift box"),
          slots: [{ quantity: 1, options: [{ collectionId: collection.id }] }],
        },
      ],
    });
    expect(unsent).toBeNull();
    const { product } = await spice([{ prices: [] }], "DRAFT");
    const joined = await patched(product, {
      status: "PUBLISHED",
      collections: { add: [collection.id] },
    });
    expect(joined.error).toBeNull();
    const drafted = await patched(await read(product.id), { status: "DRAFT" });
    expect(drafted.error).toBeNull();
    const leaving = await patched(await read(product.id), {
      status: "PUBLISHED",
      collections: { remove: [collection.id] },
    });
    expect(leaving.error).toMatchObject({
      status: 400,
      value: { code: "PUBLISH_PRICE_REQUIRED" },
    });
    const { product: created } = await spice([{ prices: [] }], "PUBLISHED", [
      collection.id,
    ]);
    expect(created.status).toBe("PUBLISHED");
    await expectNoDrift(testDb);
  });

  it("empties a store's prices when a pack sold elsewhere holds its products", async () => {
    const [own, other] = await Promise.all([
      createShop(headers.cookie),
      createShop(headers.cookie),
    ]);
    const { product } = await spice([
      { prices: [{ storeId: own.id, amount: 400 }] },
    ]);
    const { stores } = treaty(storeRouter, { headers });
    const empty = () =>
      stores({ storeId: own.id }).patch(
        { prices: {} },
        { headers: { "x-version": own.version } },
      );
    await pack([product.variants[0]?.id ?? ""], "ARCHIVED", [
      { storeId: other.id, amount: 1500 },
    ]);
    expect((await empty()).error).toMatchObject({
      status: 409,
      value: { code: "STORE_PRICES_SELL_PUBLISHED", ids: [product.id] },
    });
    await pack([product.variants[0]?.id ?? ""], "PUBLISHED", [
      { storeId: other.id, amount: 1500 },
    ]);
    expect((await empty()).error).toBeNull();
    expect((await read(product.id)).variants).toMatchObject([{ prices: {} }]);
    await expectNoDrift(testDb);
  });
});
