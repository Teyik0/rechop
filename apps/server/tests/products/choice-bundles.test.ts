import { describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { collectionRouter } from "@spice-world/server/modules/collections";
import { inventoryRouter } from "@spice-world/server/modules/inventories";
import { productsRouter } from "@spice-world/server/modules/products";
import type * as ProductModel from "@spice-world/server/modules/products/model";
import { adminView } from "@spice-world/server/modules/products/model";

import { testDb } from "../setup";
import {
  createSessionCookie,
  createSharedVariants,
  createTestStock,
  createTestVariant,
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
const collectionsApi = treaty(collectionRouter, { headers });
const inventoriesApi = treaty(inventoryRouter, { headers });
const visitor = treaty(productsRouter);
const cumin = `${import.meta.dir}/../public/cumin.webp`;

type BundleVariant = ProductModel.bundleVariantCreate;
type Bundle = ProductModel.bundleResult;
type Option = ProductModel.slotOption;

const component = (
  price: number,
  stock: number,
  options: { lowStockAt?: number; status?: "DRAFT" } = {},
) => createTestVariant(testDb, { price, stock, ...options });

const choiceBox = (
  slots: { quantity: number; options: Option[] }[],
  price = 1500,
): BundleVariant => ({ price, names: named("choice box"), slots });

const postPack = (
  variants: BundleVariant[],
  status: ProductModel.productStatus = "PUBLISHED",
) =>
  api.products.post({
    kind: "BUNDLE",
    translations: translated(`pack ${randomLowerString(8)}`),
    status,
    images: [{ position: 0, file: file(cumin) }],
    variants,
  });

const readProduct = async (id: string) => {
  const { data } = await api
    .products({ id })
    .get({ query: { locale: LOCALE } });
  expectDefined(data);
  return adminView(data);
};

const readPack = async (id: string) => {
  const product = await readProduct(id);
  if (product.kind !== "BUNDLE") {
    throw new Error("Expected a pack");
  }
  return product;
};

const created = async (variants: BundleVariant[], status?: "DRAFT") => {
  const { data, error } = await postPack(variants, status);
  expect(error).toBeNull();
  expectDefined(data);
  return await readPack(data.id);
};

const firstVariant = (pack: Bundle) => {
  const [variant] = pack.variants;
  expectDefined(variant);
  return variant;
};

const patchPack = (pack: Bundle, body: ProductModel.patchBody) =>
  api
    .products({ id: pack.id })
    .patch(body, { headers: { "x-version": pack.version } });

const stateOf = async (id: string) => (await readPack(id)).stockState;

const newCollection = async (productIds: string[] = []) => {
  const { data, error } = await collectionsApi.collections.post({
    handle: `choice-${randomLowerString(10)}`,
    translations: named("picks"),
    productIds,
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const readCollection = async (id: string) => {
  const { data } = await collectionsApi.collections({ id }).get();
  expectDefined(data);
  return data;
};

const count = (inventoryId: string, value: number) =>
  inventoriesApi.inventories({ id: inventoryId }).patch({ count: value });

describe.concurrent("Packs with choices", () => {
  it("creates slots of several options and of a collection, and reads them back", async () => {
    const [a, b, member] = await Promise.all([
      component(400, 10),
      component(700, 8),
      component(300, 5),
    ]);
    const box = await createTestStock(testDb, { onHand: 4 });
    const collection = await newCollection([member.productId]);
    const pack = await created([
      choiceBox([
        {
          quantity: 2,
          options: [{ variantId: a.id }, { variantId: b.id, priceDelta: 150 }],
        },
        {
          quantity: 1,
          options: [{ collectionId: collection.id, priceDelta: 50 }],
        },
        { quantity: 1, options: [{ inventoryId: box.id }] },
      ]),
    ]);
    const variant = firstVariant(pack);
    expect(variant).toMatchObject({
      choice: true,
      available: null,
      stockState: "in",
      fromPrice: 1500 + 2 * 0 + 50,
      value: 2 * 400 + 300,
      slots: [
        {
          quantity: 2,
          options: [
            { variantId: a.id, priceDelta: 0, stockState: "in" },
            { variantId: b.id, priceDelta: 150, stockState: "in" },
          ],
        },
        {
          options: [
            {
              collectionId: collection.id,
              collectionName: { [LOCALE]: "picks" },
              priceDelta: 50,
              variants: [
                {
                  variantId: member.id,
                  productId: member.productId,
                  price: 300,
                  stockState: "in",
                },
              ],
            },
          ],
        },
        {
          options: [{ inventoryId: box.id, priceDelta: 0, stockState: "in" }],
        },
      ],
    });
    expect(pack).toMatchObject({ priceMin: 1550, priceMax: 1550 });

    const { data: shown } = await visitor
      .products({ id: pack.id })
      .get({ query: { locale: LOCALE } });
    expect(shown).toMatchObject({
      priceMin: 1550,
      variants: [
        {
          choice: true,
          fromPrice: 1550,
          slots: [
            {
              options: [
                { variantId: a.id, priceDelta: 0 },
                { variantId: b.id, priceDelta: 150 },
              ],
            },
            {
              options: [
                {
                  collectionId: collection.id,
                  collectionName: "picks",
                  variants: [
                    {
                      variantId: member.id,
                      productName: expect.any(String),
                      stockState: "in",
                    },
                  ],
                },
              ],
            },
            { options: [{ name: box.name, stockState: "in" }] },
          ],
        },
      ],
    });
    expect(shown?.variants[0]).not.toHaveProperty("available");
    await expectNoDrift(testDb);
  });

  it("changes an option's priceDelta, and refuses to change its target", async () => {
    const [a, b, c] = await Promise.all([
      component(400, 10),
      component(700, 8),
      component(500, 8),
    ]);
    const pack = await created([
      choiceBox([
        { quantity: 2, options: [{ variantId: a.id }, { variantId: b.id }] },
      ]),
    ]);
    const variant = firstVariant(pack);
    const [slot] = variant.slots;
    expectDefined(slot);
    const [first, second] = slot.options;
    expectDefined(first);
    expectDefined(second);

    const retarget = {
      variants: {
        update: [
          {
            id: variant.id,
            slots: {
              update: [
                {
                  id: slot.id,
                  options: {
                    update: [{ id: first.id, variantId: c.id }],
                  },
                },
              ],
            },
          },
        ],
      },
    } as unknown as ProductModel.patchBody;
    const retargeted = await patchPack(pack, retarget);
    expect(retargeted.error?.status).toBe(422);

    const { data, error } = await patchPack(pack, {
      variants: {
        update: [
          {
            id: variant.id,
            slots: {
              update: [
                {
                  id: slot.id,
                  options: {
                    update: [
                      { id: first.id, priceDelta: 100 },
                      { id: second.id, priceDelta: 30 },
                    ],
                  },
                },
              ],
            },
          },
        ],
      },
    });
    expect(error).toBeNull();
    expectDefined(data);
    expect(data.version).toBe(pack.version + 1);
    expect(firstVariant(adminView(data) as Bundle)).toMatchObject({
      fromPrice: 1500 + 2 * 30,
      slots: [
        {
          id: slot.id,
          options: [
            { id: first.id, variantId: a.id, priceDelta: 100 },
            { id: second.id, variantId: b.id, priceDelta: 30 },
          ],
        },
      ],
    });
    expect(adminView(data).priceMin).toBe(1560);
    await expectNoDrift(testDb);
  });

  it("lists every unresolved reference and every option offered twice at once", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const pack = await created([
      choiceBox([{ quantity: 1, options: [{ variantId: a.id }] }]),
    ]);
    const variant = firstVariant(pack);
    const [slot] = variant.slots;
    expectDefined(slot);
    const missingCollection = crypto.randomUUID();
    const missingVariant = crypto.randomUUID();
    const { error } = await patchPack(pack, {
      variants: {
        update: [
          {
            id: variant.id,
            slots: {
              create: [
                {
                  quantity: 1,
                  options: [
                    { collectionId: missingCollection },
                    { variantId: missingVariant },
                    { variantId: b.id },
                    { variantId: b.id, priceDelta: 10 },
                  ],
                },
              ],
              update: [
                { id: slot.id, options: { create: [{ variantId: a.id }] } },
              ],
            },
          },
        ],
      },
    });
    expect(error?.status).toBe(422);
    const problems =
      error?.status === 422 && error.value.code === "PATCH_REJECTED"
        ? error.value.details.problems
        : [];
    expect(problems.map(({ code }) => code).toSorted()).toEqual([
      "BUNDLE_COLLECTION_NOT_FOUND",
      "BUNDLE_COMPONENT_NOT_FOUND",
      "BUNDLE_OPTION_DUPLICATE",
    ]);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "BUNDLE_COLLECTION_NOT_FOUND",
          ids: [missingCollection],
        }),
        expect.objectContaining({
          code: "BUNDLE_OPTION_DUPLICATE",
          ids: expect.arrayContaining([a.id, b.id]),
        }),
      ]),
    );
    expect(await readPack(pack.id)).toEqual(pack);
  });

  it("keeps a collection a pack slot offers until the option is gone", async () => {
    const member = await component(300, 5);
    const collection = await newCollection([member.productId]);
    const pack = await created([
      choiceBox([{ quantity: 1, options: [{ collectionId: collection.id }] }]),
    ]);
    const refused = await collectionsApi
      .collections({ id: collection.id })
      .delete();
    expect(refused.error).toMatchObject({
      status: 409,
      value: { code: "COLLECTION_IN_BUNDLE" },
    });

    const variant = firstVariant(pack);
    const [slot] = variant.slots;
    const [option] = slot?.options ?? [];
    expectDefined(slot);
    expectDefined(option);
    const { error } = await patchPack(pack, {
      variants: {
        update: [
          {
            id: variant.id,
            slots: {
              update: [
                {
                  id: slot.id,
                  options: {
                    delete: [option.id],
                    create: [{ variantId: member.id }],
                  },
                },
              ],
            },
          },
        ],
      },
    });
    expect(error).toBeNull();
    const deleted = await collectionsApi
      .collections({ id: collection.id })
      .delete();
    expect(deleted.status).toBe(200);
    await expectNoDrift(testDb);
  });

  it("draws on its components' stock while fixed, not while it lets the customer choose", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const pack = await created([
      choiceBox([{ quantity: 2, options: [{ variantId: a.id }] }]),
    ]);
    const consumers = async () => {
      const { data } = await inventoriesApi
        .inventories({ id: a.inventoryId })
        .products.get({ query: {} });
      return (data ?? []).map(({ productId }) => productId);
    };
    expect(firstVariant(pack)).toMatchObject({ choice: false, available: 5 });
    expect(await consumers()).toContain(pack.id);

    const variant = firstVariant(pack);
    const [slot] = variant.slots;
    expectDefined(slot);
    const { data: chosen, error } = await patchPack(pack, {
      variants: {
        update: [
          {
            id: variant.id,
            slots: {
              update: [
                { id: slot.id, options: { create: [{ variantId: b.id }] } },
              ],
            },
          },
        ],
      },
    });
    expect(error).toBeNull();
    expectDefined(chosen);
    const choice = await readPack(pack.id);
    expect(firstVariant(choice)).toMatchObject({
      choice: true,
      available: null,
      stockState: "in",
    });
    expect(await consumers()).not.toContain(pack.id);
    await expectNoDrift(testDb);

    const added = firstVariant(choice).slots[0]?.options.find(
      (option) => "variantId" in option && option.variantId === b.id,
    );
    expectDefined(added);
    const { error: back } = await patchPack(choice, {
      variants: {
        update: [
          {
            id: variant.id,
            slots: {
              update: [{ id: slot.id, options: { delete: [added.id] } }],
            },
          },
        ],
      },
    });
    expect(back).toBeNull();
    expect(firstVariant(await readPack(pack.id))).toMatchObject({
      choice: false,
      available: 5,
    });
    expect(await consumers()).toContain(pack.id);
    await expectNoDrift(testDb);
  });

  it("is sellable while its options together fill each slot, and low once only low stocks do", async () => {
    const [a, b] = await Promise.all([
      component(400, 1, { lowStockAt: 1 }),
      component(700, 1),
    ]);
    const pack = await created([
      choiceBox([
        { quantity: 2, options: [{ variantId: a.id }, { variantId: b.id }] },
      ]),
    ]);
    expect(pack.stockState).toBe("low");

    expect((await count(b.inventoryId, 0)).error).toBeNull();
    expect(await stateOf(pack.id)).toBe("out");
    expect(
      firstVariant(await readPack(pack.id)).slots[0]?.options,
    ).toMatchObject([{ stockState: "low" }, { stockState: "out" }]);

    expect((await count(b.inventoryId, 5)).error).toBeNull();
    expect(await stateOf(pack.id)).toBe("in");

    expect((await count(b.inventoryId, 1)).error).toBeNull();
    expect(await stateOf(pack.id)).toBe("low");
    await expectNoDrift(testDb);
  });

  it("counts a stock its options share once, and prices from the options a customer can pick", async () => {
    const [light, heavy] = await createSharedVariants(testDb, {
      quantity: 500,
      usages: [500, 500],
    });
    expectDefined(light);
    expectDefined(heavy);
    const shared = await created([
      choiceBox([
        {
          quantity: 2,
          options: [{ variantId: light.id }, { variantId: heavy.id }],
        },
      ]),
    ]);
    expect(shared.stockState).toBe("out");
    expect((await count(light.inventoryId, 1000)).error).toBeNull();
    expect(await stateOf(shared.id)).toBe("in");

    const [fixed, member] = await Promise.all([
      component(400, 10),
      component(300, 10, { status: "DRAFT" }),
    ]);
    const collection = await newCollection([member.productId]);
    const priced = await created([
      choiceBox([
        {
          quantity: 1,
          options: [
            { variantId: fixed.id, priceDelta: 100 },
            { collectionId: collection.id },
          ],
        },
      ]),
    ]);
    expect(priced.priceMin).toBe(1600);
    const owner = await readProduct(member.productId);
    const { error } = await api
      .products({ id: member.productId })
      .patch(
        { status: "PUBLISHED" },
        { headers: { "x-version": owner.version } },
      );
    expect(error).toBeNull();
    expect((await readPack(priced.id)).priceMin).toBe(1500);
    await expectNoDrift(testDb);
  });

  it("follows the stock of a collection's products", async () => {
    const [first, second] = await Promise.all([
      component(300, 1),
      component(350, 0),
    ]);
    const collection = await newCollection([first.productId, second.productId]);
    const pack = await created([
      choiceBox([{ quantity: 2, options: [{ collectionId: collection.id }] }]),
    ]);
    expect(pack.stockState).toBe("out");

    expect((await count(second.inventoryId, 1)).error).toBeNull();
    expect(await stateOf(pack.id)).toBe("in");

    expect((await count(first.inventoryId, 0)).error).toBeNull();
    expect(await stateOf(pack.id)).toBe("out");
    await expectNoDrift(testDb);
  });

  it("refreshes as products enter and leave a collection it offers, from either side", async () => {
    const [first, second, third] = await Promise.all([
      component(300, 3),
      component(350, 3),
      component(320, 3),
    ]);
    const collection = await newCollection();
    const pack = await created([
      choiceBox([{ quantity: 1, options: [{ collectionId: collection.id }] }]),
    ]);
    expect(pack.stockState).toBe("out");

    const { error: added } = await collectionsApi
      .collections({ id: collection.id })
      .patch(
        { products: { add: [first.productId] } },
        { headers: { "x-version": collection.version } },
      );
    expect(added).toBeNull();
    expect(await stateOf(pack.id)).toBe("in");
    expect(
      firstVariant(await readPack(pack.id)).slots[0]?.options[0],
    ).toMatchObject({ variants: [{ variantId: first.id }] });

    const firstProduct = await readPack(pack.id);
    expect(firstProduct.stockState).toBe("in");
    const owner = await readProduct(first.productId);
    const { error: removed } = await api
      .products({ id: first.productId })
      .patch(
        { collections: { remove: [collection.id] } },
        { headers: { "x-version": owner.version } },
      );
    expect(removed).toBeNull();
    expect(await stateOf(pack.id)).toBe("out");

    const secondOwner = await readProduct(second.productId);
    const { error: bulk } = await api.products.bulk.patch({
      products: [
        {
          id: second.productId,
          version: secondOwner.version,
          collections: { add: [collection.id] },
        },
      ],
    });
    expect(bulk).toBeNull();
    expect(await stateOf(pack.id)).toBe("in");

    const current = await readCollection(collection.id);
    const { error: replaced } = await collectionsApi
      .collections({ id: collection.id })
      .patch(
        { productIds: [third.productId] },
        { headers: { "x-version": current.version } },
      );
    expect(replaced).toBeNull();
    expect(
      firstVariant(await readPack(pack.id)).slots[0]?.options[0],
    ).toMatchObject({ variants: [{ variantId: third.id }] });

    const { error: gone } = await api
      .products({ id: third.productId })
      .delete();
    expect(gone).toBeNull();
    expect(await stateOf(pack.id)).toBe("out");
    await expectNoDrift(testDb);
  });

  it("offers only the published products of a collection, without blocking their status", async () => {
    const member = await component(300, 4, { status: "DRAFT" });
    const collection = await newCollection([member.productId]);
    const pack = await created([
      choiceBox([{ quantity: 1, options: [{ collectionId: collection.id }] }]),
    ]);
    expect(pack.stockState).toBe("out");

    const setStatus = async (status: ProductModel.productStatus) => {
      const owner = await readProduct(member.productId);
      return await api
        .products({ id: member.productId })
        .patch({ status }, { headers: { "x-version": owner.version } });
    };
    expect((await setStatus("PUBLISHED")).error).toBeNull();
    expect(await stateOf(pack.id)).toBe("in");
    expect(
      firstVariant(await readPack(pack.id)).slots[0]?.options[0],
    ).toMatchObject({ variants: [{ variantId: member.id }] });

    expect((await setStatus("ARCHIVED")).error).toBeNull();
    expect(await stateOf(pack.id)).toBe("out");
    expect(
      firstVariant(await readPack(pack.id)).slots[0]?.options[0],
    ).toMatchObject({ variants: [] });

    const owner = await readProduct(member.productId);
    const { error: bulk } = await api.products.bulk.patch({
      products: [
        { id: member.productId, version: owner.version, status: "PUBLISHED" },
      ],
    });
    expect(bulk).toBeNull();
    expect(await stateOf(pack.id)).toBe("in");
    await expectNoDrift(testDb);
  });

  it("sells a bundleOnly variant through a published pack offering its collection", async () => {
    const member = await component(300, 4);
    const owner = await readProduct(member.productId);
    const { error } = await api
      .products({ id: member.productId })
      .patch(
        { variants: { update: [{ id: member.id, bundleOnly: true }] } },
        { headers: { "x-version": owner.version } },
      );
    expect(error).toBeNull();
    const unsold = async () => {
      const { data } = await api.products.get({
        query: { locale: LOCALE, bundleOnly: "unsold", take: 100 },
      });
      return (data ?? []).some(({ id }) => id === member.productId);
    };
    expect(await unsold()).toBe(true);

    const collection = await newCollection([member.productId]);
    const pack = await created([
      choiceBox([{ quantity: 1, options: [{ collectionId: collection.id }] }]),
    ]);
    expect(await unsold()).toBe(false);
    expect(firstVariant(pack).slots[0]?.options[0]).toMatchObject({
      variants: [{ variantId: member.id }],
    });
    await expectNoDrift(testDb);
  });

  it("keeps the status rules for a variant a choice slot names", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    await created([
      choiceBox([
        { quantity: 1, options: [{ variantId: a.id }, { variantId: b.id }] },
      ]),
    ]);
    const owner = await readProduct(a.productId);
    const { error } = await api
      .products({ id: a.productId })
      .patch({ status: "DRAFT" }, { headers: { "x-version": owner.version } });
    expect(error).toMatchObject({
      status: 409,
      value: { code: "PRODUCT_IN_BUNDLE" },
    });

    const draft = await component(500, 3, { status: "DRAFT" });
    const { error: unpublished } = await postPack([
      choiceBox([
        {
          quantity: 1,
          options: [{ variantId: a.id }, { variantId: draft.id }],
        },
      ]),
    ]);
    expect(unpublished).toMatchObject({
      status: 409,
      value: { code: "BUNDLE_COMPONENT_UNPUBLISHED" },
    });
  });

  it("refuses a variant whose priciest choices would exceed the highest price", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const { error } = await postPack([
      choiceBox(
        [
          {
            quantity: 100,
            options: [
              { variantId: a.id },
              { variantId: b.id, priceDelta: 1_000_000 },
            ],
          },
        ],
        1000,
      ),
    ]);
    expect(error).toMatchObject({
      status: 400,
      value: { code: "INVALID_BUNDLE" },
    });
  });
});
