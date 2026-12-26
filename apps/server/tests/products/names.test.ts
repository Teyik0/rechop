import { afterAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { productsRouter } from "@rechop/server/modules/products";
import { NAME_ERROR } from "@rechop/server/modules/shared";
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
  randomLowerString,
  translated,
} from "../utils/helper";

await mockUtapi();
const api = treaty(productsRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});
const shop = treaty(storeRouter).stores({ storeId: spiceWorldStoreId });
const { id: categoryId } = await createTestCategory({
  testDb,
  attributeCount: 1,
  attributeValueCount: 1,
});
const photo = `${import.meta.dir}/../public/cumin.webp`;
const at = (version: number) => ({ headers: { "x-version": version } });
const renamed = (name: string) => ({
  translations: { update: [{ locale: LOCALE, name }] },
});

const post = async (name: string) =>
  await api.products.post({
    categoryId,
    status: "PUBLISHED",
    translations: translated(name),
    images: [{ file: file(photo), position: 0 }],
    variants: [{ attributeValueIds: [], prices: priced(1100), stock: null }],
  });

const posted = async (name: string) => {
  const { data, error } = await post(name);
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

afterAll(async () => {
  await expectNoDrift(testDb);
});

describe.concurrent("Product names and addresses", () => {
  it.each([
    ["chicken 65", "chicken-65"],
    ["naan à l'ail", "naan-à-l-ail"],
    ["soda sri-lankais", "soda-sri-lankais"],
    ["vittel 1.5 l", "vittel-1-5-l"],
    ["sauce no.", "sauce-no"],
    ["curry vert", "curry-vert"],
  ])("sells %s at the address %s", async (name, slug) => {
    const word = randomLowerString(8);
    const product = await posted(`${word} ${name}`);
    const { data } = await shop.products
      .slug({ slug: `${word}-${slug}` })
      .get({ query: { locale: LOCALE } });
    expect(data).toMatchObject({ id: product.id, name: `${word} ${name}` });
  });

  it.each([
    "naan à l’ail",
    "Chicken 65",
    "vittel (1l)",
    "riz  nature",
    "'riz",
    "new",
    "new.",
    "x",
  ])("refuses the name %s", async (name) => {
    const { error } = await post(name);
    expect(error).toMatchObject({
      status: 422,
      value: {
        property: "/translations/0/name",
        detail: expect.stringContaining(NAME_ERROR),
      },
    });
  });

  it.each([
    ["chicken-65", ["chicken 65", "65"]],
    ["st.germain", ["st germain", "germain"]],
    ["menu no.1", ["menu 1", "no.1"]],
    ["vittel 1.5 l", ["vittel 1.5", "1.5"]],
  ])("finds %s without its hyphen or its dot", async (name, searches) => {
    const word = randomLowerString(8);
    const { id } = await posted(`${word} ${name}`);
    const found = await Promise.all(
      searches.map(
        async (search) =>
          await shop.products.get({
            query: { locale: LOCALE, name: `${word} ${search}` },
          }),
      ),
    );
    for (const { data } of found) {
      expect(data).toEqual([expect.objectContaining({ id })]);
    }
  });

  it("refuses a second name with the same address, however it is written", async () => {
    const word = randomLowerString(8);
    const [taken, other] = await Promise.all([
      posted(`st. ${word}`),
      posted(`autre ${word}`),
    ]);
    const conflict = {
      status: 409,
      value: {
        code: "PRODUCT_NAME_ALREADY_EXISTS",
        detail: expect.stringContaining("web address"),
      },
    };
    const [created, patched, bulked] = await Promise.all([
      post(`st ${word}`),
      api
        .products({ id: other.id })
        .patch(renamed(`st-${word}`), at(other.version)),
      api.products.bulk.patch({
        products: [
          {
            id: other.id,
            version: other.version,
            ...renamed(`st'${word}`),
          },
        ],
      }),
    ]);
    expect(created.error).toMatchObject(conflict);
    expect(patched.error).toMatchObject(conflict);
    expect(bulked.error).toMatchObject({
      status: 422,
      value: {
        details: {
          products: [
            {
              id: other.id,
              code: "PRODUCT_NAME_ALREADY_EXISTS",
              detail: expect.stringContaining(taken.id),
            },
          ],
        },
      },
    });
  });

  it("keeps the address when a new name gives the same one", async () => {
    const word = randomLowerString(8);
    const product = await posted(`st ${word}`);
    const { data } = await api
      .products({ id: product.id })
      .patch(renamed(`st. ${word}`), at(product.version));
    expect(data?.translations[LOCALE]).toMatchObject({
      name: `st. ${word}`,
      slug: `st-${word}`,
    });
    const found = await shop.products
      .slug({ slug: `st-${word}` })
      .get({ query: { locale: LOCALE } });
    expect(found.data).toMatchObject({ id: product.id });
  });

  it.each(["'", "’"])(
    "finds a name typed with the apostrophe %s",
    async (apostrophe) => {
      const word = randomLowerString(8);
      const product = await posted(`naan à l'${word}`);
      const typed = `l${apostrophe}${word}`;
      const [listed, picked] = await Promise.all([
        shop.products.get({ query: { locale: LOCALE, name: typed } }),
        api.products.components.get({ query: { q: typed } }),
      ]);
      expect(listed.data?.map(({ id }) => id)).toEqual([product.id]);
      expect(picked.data?.variants.map(({ productId }) => productId)).toEqual([
        product.id,
      ]);
    },
  );
});
