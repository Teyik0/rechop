import { afterAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import { localeRouter } from "@rechop/server/modules/locales";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";

import { priced, spiceWorldStoreId, testDb } from "../setup";
import {
  createMember,
  createSessionCookie,
  createTestCategory,
  exactly,
  expectDefined,
  expectNoDrift,
  expectSingle,
  file,
  LOCALE,
  mockUtapi,
  named,
  randomLowerString,
} from "../utils/helper";

await mockUtapi();
const cumin = `${import.meta.dir}/../public/cumin.webp`;
const headers = { cookie: await createSessionCookie(testDb) };
const api = treaty(productsRouter, { headers });
const stocks = treaty(inventoryRouter, { headers });

afterAll(async () => {
  await expectNoDrift(testDb);
});

const texts = (name: string, locales: string[]) =>
  locales.map((locale) => ({
    locale: locale as typeof LOCALE,
    name: `${name} ${locale}`,
    description: `about ${name}`,
  }));

describe.concurrent("Product facets in a second language", () => {
  const bilingual = async () => {
    const { cookie, organizationId } = await createMember(testDb);
    const own = { headers: { cookie } };
    const { products } = treaty(productsRouter, own);
    const { locales } = treaty(localeRouter, own);
    const added = await locales.post({ code: "en" });
    expect(added.error).toBeNull();
    const enabled = await locales({ code: "en" }).patch({ enabled: true });
    expect(enabled.error).toBeNull();
    const category = await createTestCategory({ testDb, organizationId });
    const post = (
      status: ProductModel.productStatus,
      languages: string[] = [LOCALE, "en"],
    ) =>
      products.post({
        translations: texts(`herb ${randomLowerString(10)}`, languages),
        status,
        categoryId: category.id,
        images: [{ position: 0, file: file(cumin) }],
        variants: [{ prices: [], attributeValueIds: [], stock: null }],
      });
    return { products, category, post };
  };

  it("cannot leave a product out of a live language, so its facets count the products its list shows", async () => {
    const { products, category, post } = await bilingual();
    const french = await post("DRAFT", [LOCALE]);
    expect(french.error).toMatchObject({
      status: 422,
      value: { code: "TRANSLATION_MISSING", locales: ["en"] },
    });
    const created = await Promise.all(
      (["DRAFT", "DRAFT", "DRAFT", "ARCHIVED"] as const).map(
        async (status) => {
          const { data, error } = await post(status);
          expect(error).toBeNull();
          expectSingle(data);
          return data;
        },
      ),
    );
    const [first] = created;
    expectDefined(first);
    const removed = await products({ id: first.id }).patch(
      { translations: { delete: ["en"] } },
      { headers: { "x-version": first.version } },
    );
    expect(removed.error).toMatchObject({
      value: { code: "TRANSLATION_REQUIRED" },
    });

    for (const locale of [LOCALE, "en"] as const) {
      const categories = [category.id];
      // biome-ignore lint/performance/noAwaitInLoops: one language after the other keeps the failure readable
      const [listed, published, draft, untracked, counted] = await Promise.all(
        [
          products.get({ query: { locale, categories, take: 100 } }),
          products.get({
            query: { locale, categories, status: "PUBLISHED", take: 100 },
          }),
          products.get({
            query: { locale, categories, status: "DRAFT", take: 100 },
          }),
          products.get({
            query: { locale, categories, stock: "untracked", take: 100 },
          }),
          products.facets.get({ query: { locale, categories } }),
        ],
      );
      expect(counted.error).toBeNull();
      expect(listed.data).toHaveLength(4);
      expect(counted.data).toMatchObject({
        status: exactly({
          ALL: listed.data?.length ?? -1,
          PUBLISHED: published.data?.length ?? -1,
          DRAFT: draft.data?.length ?? -1,
          ARCHIVED: 1,
        }),
        stock: exactly({ low: 0, out: 0, untracked: untracked.data?.length ?? -1 }),
        category: exactly({ [category.id]: 4 }),
        stats: exactly({ all: 4, published: 0, draft: 3, low: 0, out: 0 }),
      });
    }
  });
});

describe.concurrent("A store's stock sort as stocks move", () => {
  const recounted = async () => {
    for (let tries = 0; tries < 200; tries += 1) {
      // biome-ignore lint/performance/noAwaitInLoops: waits for the recount the read started
      const { data } = await api.products.facets.get({
        query: { locale: LOCALE, storeId: spiceWorldStoreId },
      });
      if (data && !data.preparing) {
        return;
      }
      await Bun.sleep(50);
    }
    throw new Error("the store's stock is still being recounted");
  };

  const single = async (quantity: number) => {
    const { data, error } = await api.products.post({
      translations: texts(`pepper ${randomLowerString(10)}`, [LOCALE]),
      status: "PUBLISHED",
      categoryId: (await createTestCategory({ testDb })).id,
      images: [{ position: 0, file: file(cumin) }],
      inventories: [
        { ref: "pot", name: "pot", dimension: "COUNT", quantity, lowStockAt: 5 },
      ],
      variants: [
        {
          prices: priced(500),
          attributeValueIds: [],
          stock: [{ ref: "pot", quantityPerUnit: 1 }],
        },
      ],
    });
    expect(error).toBeNull();
    expectSingle(data);
    const [pot] = data.inventories;
    const [variant] = data.variants;
    expectDefined(pot);
    expectDefined(variant);
    return { id: data.id, potId: pot.id, variantId: variant.id };
  };

  const sorted = async (
    ids: string[],
    sortBy: "level" | "stock",
  ): Promise<[string, number | null][]> => {
    await recounted();
    const { data, error } = await api.products.get({
      query: {
        locale: LOCALE,
        storeId: spiceWorldStoreId,
        ids,
        sortBy,
        sortDir: "asc",
      },
    });
    expect(error).toBeNull();
    expectDefined(data);
    return data.map(({ id, totalStock }) => [id, totalStock]);
  };

  it("reorders the products and their pack on a move that crosses no threshold", async () => {
    const [thyme, sage] = await Promise.all([single(30), single(20)]);
    const { data: pack, error } = await api.products.post({
      kind: "BUNDLE",
      translations: texts(`box ${randomLowerString(10)}`, [LOCALE]),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(cumin) }],
      variants: [
        {
          prices: priced(1500),
          names: named("box"),
          slots: [
            { quantity: 1, options: [{ variantId: thyme.variantId }] },
            { quantity: 1, options: [{ variantId: sage.variantId }] },
          ],
        },
      ],
    });
    expect(error).toBeNull();
    expectDefined(pack);
    const ids = [thyme.id, sage.id, pack.id];
    // Level is the stock over its low threshold: thyme 30/5, sage 20/5; a pack counts no stock of its own.
    expect(await sorted(ids, "level")).toEqual([
      [sage.id, 20],
      [thyme.id, 30],
      [pack.id, null],
    ]);

    // 30 to 15 crosses no low threshold, no quantity per unit, and empties nothing.
    const moved = await stocks
      .inventories({ id: thyme.potId })
      .patch({ adjust: -15 });
    expect(moved.error).toBeNull();
    expect(await sorted(ids, "level")).toEqual([
      [thyme.id, 15],
      [sage.id, 20],
      [pack.id, null],
    ]);
    expect(await sorted(ids, "stock")).toEqual([
      [thyme.id, 15],
      [sage.id, 20],
      [pack.id, null],
    ]);

    // Assembling moves both components and the pack's own ready-made stock.
    const assembled = await stocks.inventories
      .assembly({ variantId: pack.variants[0]?.id ?? "" })
      .post({ quantity: 6 });
    expect(assembled.error).toBeNull();
    expect(await sorted(ids, "level")).toEqual([
      [thyme.id, 9],
      [sage.id, 14],
      [pack.id, null],
    ]);
  });
});
