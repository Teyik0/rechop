import { afterAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { collectionRouter } from "@rechop/server/modules/collections";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { storeRouter } from "@rechop/server/modules/stores";

import { priced, spiceWorldStoreId, testDb } from "../setup";
import {
  createSessionCookie,
  createTestCategory,
  expectDefined,
  expectNoDrift,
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
const { collections } = treaty(collectionRouter, { headers });
const visitor = treaty(storeRouter).stores({ storeId: spiceWorldStoreId });
const cumin = `${import.meta.dir}/../public/cumin.webp`;

const category = await createTestCategory({ testDb });

const single = async (taxRate?: ProductModel.taxRate) => {
  const { data, error } = await api.products.post({
    translations: translated(`dish ${randomLowerString(8)}`),
    status: "PUBLISHED",
    categoryId: category.id,
    ...(taxRate && { taxRate }),
    images: [{ position: 0, file: file(cumin) }],
    variants: [{ attributeValueIds: [], prices: priced(1000), stock: null }],
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const pack = async (taxRate?: ProductModel.taxRate | null) => {
  const item = await single(1000);
  const { data, error } = await api.products.post({
    kind: "BUNDLE",
    translations: translated(`menu ${randomLowerString(8)}`),
    status: "DRAFT",
    ...(taxRate !== undefined && { taxRate }),
    variants: [
      {
        prices: priced(1500),
        names: named("menu"),
        slots: [
          { quantity: 1, options: [{ variantId: item.variants[0]?.id ?? "" }] },
        ],
      },
    ],
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const patch = (
  { id, version }: { id: string; version: number },
  body: ProductModel.patchBody,
) => api.products({ id }).patch(body, { headers: { "x-version": version } });

describe.concurrent("VAT rate of a product", () => {
  it("is 20 % until the merchant says otherwise", async () => {
    expect((await single()).taxRate).toBe(2000);
    expect((await pack()).taxRate).toBe(2000);
  });

  it("is kept with an uploaded image, and read back in the list", async () => {
    const dish = await single(1000);
    expect(dish.taxRate).toBe(1000);
    const name = dish.translations[LOCALE]?.name;
    const { data } = await api.products.get({
      query: { locale: LOCALE, name },
    });
    expect(data?.map(({ taxRate }) => taxRate)).toEqual([1000]);
  });

  it("changes, and sending the same rate changes nothing", async () => {
    const dish = await single(1000);
    const changed = await patch(dish, { taxRate: 550 });
    expect(changed.data).toMatchObject({ taxRate: 550, version: 2 });
    const same = await patch({ ...dish, version: 2 }, { taxRate: 550 });
    expect(same.data).toMatchObject({ taxRate: 550, version: 2 });
  });

  it("refuses a rate France does not have", async () => {
    const dish = await single();
    const { status } = await patch(dish, {
      taxRate: 1960 as ProductModel.taxRate,
    });
    expect(status).toBe(422);
  });

  it("lets a pack, and only a pack, follow its contents", async () => {
    expect((await pack(null)).taxRate).toBeNull();
    const menu = await pack();
    const split = await patch(menu, { taxRate: null });
    expect(split.data).toMatchObject({ taxRate: null, version: 2 });
    const withPhoto = await patch(await pack(), {
      taxRate: null,
      images: { create: [{ position: 0, file: file(cumin) }] },
    });
    expect(withPhoto.data).toMatchObject({
      taxRate: null,
      images: [{ position: 0 }],
    });

    const refused = await patch(await single(), { taxRate: null });
    expect(refused.status).toBe(422);
    expect(refused.error?.value).toMatchObject({ code: "TAX_RATE_REQUIRED" });
  });

  it("changes for a whole shelf at once, or for none of it", async () => {
    const [wine, dish, menu] = [await single(), await single(), await pack()];
    const products = [wine, dish, menu];
    const refused = await api.products.bulk.patch({
      products: products.map(({ id, version }) => ({
        id,
        version,
        taxRate: null,
      })),
    });
    expect(refused.status).toBe(422);

    const { data } = await api.products.bulk.patch({
      products: [
        { id: dish.id, version: dish.version, taxRate: 1000 },
        { id: menu.id, version: menu.version, taxRate: null },
        { id: wine.id, version: wine.version, status: "DRAFT" },
      ],
    });
    expect(data?.count).toBe(3);
    const rates = await Promise.all(
      products.map(async ({ id }) => {
        const read = await api
          .products({ id })
          .get({ query: { locale: LOCALE } });
        return read.data?.taxRate;
      }),
    );
    expect(rates).toEqual([2000, 1000, null]);

    const again = await api.products.bulk.patch({
      products: [
        { id: dish.id, version: dish.version + 1, taxRate: 1000 },
        { id: menu.id, version: menu.version + 1, taxRate: 2000 },
      ],
    });
    expect(again.data?.products).toEqual([
      { id: dish.id, version: dish.version + 1 },
      { id: menu.id, version: menu.version + 2 },
    ]);
  });

  it("says the highest rate of what a collection sells, to the merchant alone", async () => {
    const [dish, water, wine] = await Promise.all([
      single(1000),
      single(550),
      single(2000),
    ]);
    const hidden = await patch(wine, { status: "DRAFT" });
    const tag = randomLowerString(12);
    const { data: collection } = await collections.post({
      handle: `drinks-${tag}`,
      translations: named(`drinks ${tag}`),
      productIds: [dish.id, water.id, wine.id],
    });
    expectDefined(collection);
    const { data: menu, error } = await api.products.post({
      kind: "BUNDLE",
      translations: translated(`menu ${tag}`),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(cumin) }],
      variants: [
        {
          prices: priced(1500),
          names: named("menu"),
          slots: [
            { quantity: 1, options: [{ collectionId: collection.id }] },
            {
              quantity: 1,
              options: [{ variantId: dish.variants[0]?.id ?? "" }],
            },
          ],
        },
      ],
    });
    expect(error).toBeNull();
    expectDefined(menu);
    const rateOf = async () => {
      const [found, read] = await Promise.all([
        api.products.components.get({ query: { ids: [collection.id] } }),
        api.products({ id: menu.id }).get({ query: { locale: LOCALE } }),
      ]);
      return [
        found.data?.collections[0],
        read.data?.kind === "BUNDLE"
          ? read.data.variants[0]?.slots[0]?.options[0]
          : null,
      ];
    };
    expect(await rateOf()).toMatchObject([
      { highestTaxRate: 1000 },
      { highestTaxRate: 1000 },
    ]);
    expectDefined(hidden.data);
    await patch(hidden.data, { status: "PUBLISHED" });
    expect(await rateOf()).toMatchObject([
      { highestTaxRate: 2000 },
      { highestTaxRate: 2000 },
    ]);
    const { data: shown } = await visitor
      .products({ id: menu.id })
      .get({ query: { locale: LOCALE } });
    expectDefined(shown);
    expect(JSON.stringify(shown)).toContain(collection.id);
    expect(JSON.stringify(shown)).not.toContain("axRate");
  });

  it("stays out of what a shop publishes", async () => {
    const dish = await single(1000);
    const { data } = await visitor
      .products({ id: dish.id })
      .get({ query: { locale: LOCALE } });
    expectDefined(data);
    expect(data).not.toHaveProperty("taxRate");
  });
});

afterAll(async () => {
  await expectNoDrift(testDb);
});
