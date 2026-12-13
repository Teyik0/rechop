import { describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { MAX_BUNDLE_SLOTS } from "@rechop/server/modules/products/model";
import { storeRouter } from "@rechop/server/modules/stores";

import {
  inList,
  priced,
  priceOf,
  spiceWorldPriceListId,
  spiceWorldStoreId,
  testDb,
} from "../setup";
import {
  createSessionCookie,
  createTestCategory,
  createTestStock,
  createTestVariant,
  expectDefined,
  expectNoDrift,
  file,
  insertVariant,
  LOCALE,
  mockUtapi,
  named,
  randomLowerString,
  translated,
} from "../utils/helper";

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const api = treaty(productsRouter, { headers });
const inventoriesApi = treaty(inventoryRouter, { headers });
const visitor = treaty(storeRouter).stores({ storeId: spiceWorldStoreId });
const cumin = `${import.meta.dir}/../public/cumin.webp`;

type BundleVariant = ProductModel.bundleVariantCreate;
type Bundle = ProductModel.bundleResult;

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

const duo = (
  first: { id: string },
  second: { id: string },
  price = 1200,
): BundleVariant => ({
  prices: priced(price),
  names: named("duo box"),
  slots: [
    { quantity: 2, options: [{ variantId: first.id }] },
    { quantity: 1, options: [{ variantId: second.id }] },
  ],
});

const read = async (id: string) => {
  const { data } = await api
    .products({ id })
    .get({ query: { locale: LOCALE } });
  expectDefined(data);
  return data;
};

const readPack = async (id: string) => {
  const product = await read(id);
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

const component = (price: number, stock: number, status?: "DRAFT") =>
  createTestVariant(testDb, { price, stock, status });

const patchPack = (pack: Bundle, body: ProductModel.patchBody) =>
  api
    .products({ id: pack.id })
    .patch(body, { headers: { "x-version": pack.version } });

const firstVariant = (pack: Bundle) => {
  const [variant] = pack.variants;
  expectDefined(variant);
  return variant;
};

const listing = async (productId: string) => {
  const row = await testDb.db.query.productListing.findFirst({
    where: { productId },
  });
  const shelf = await testDb.db.query.priceListListing.findFirst({
    where: { productId, priceListId: spiceWorldPriceListId },
  });
  expectDefined(row);
  return { ...row, priceMin: shelf?.priceMin ?? null };
};

describe.concurrent("Packs", () => {
  it("creates a pack and reads back its names, slots and value", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const { data, status } = await postPack([duo(a, b)]);
    expect(status).toBe(201);
    expectDefined(data);
    expect(data).toMatchObject({
      kind: "BUNDLE",
      categoryId: null,
      category: null,
      variants: [
        {
          prices: inList(1200),
          value: inList(2 * 400 + 700),
          names: { [LOCALE]: "duo box" },
          available: 5,
          slots: [
            {
              quantity: 2,
              position: 0,
              options: [
                {
                  variantId: a.id,
                  productId: a.productId,
                  prices: inList(400),
                },
              ],
            },
            {
              quantity: 1,
              position: 1,
              options: [
                {
                  variantId: b.id,
                  productId: b.productId,
                  prices: inList(700),
                },
              ],
            },
          ],
        },
      ],
    });
    expect(await read(data.id)).toEqual(data);

    const { data: shown } = await visitor
      .products({ id: data.id })
      .get({ query: { locale: LOCALE } });
    expect(shown).toMatchObject({
      kind: "BUNDLE",
      category: null,
      variants: [
        {
          name: "duo box",
          value: 1500,
          slots: [
            { options: [{ variantId: a.id, productName: expect.any(String) }] },
            { options: [{ variantId: b.id }] },
          ],
        },
      ],
    });
    expect(shown?.variants[0]).not.toHaveProperty("available");
    await expectNoDrift(testDb);
  });

  it("reports the problem of the pack itself, not of a single product", async () => {
    const item = await component(500, 10);
    const [badName, badPrice] = await Promise.all([
      api.products.post({
        kind: "BUNDLE",
        translations: translated("pack 42"),
        status: "DRAFT",
        images: [{ position: 0, file: file(cumin) }],
        variants: [duo(item, item)],
      }),
      postPack(
        [
          ...Array.from({ length: 11 }, (_, index) => ({
            ...duo(item, item),
            names: named(`box ${"abcdefghijk"[index]}`),
          })),
          { ...duo(item, item), prices: priced(-1) },
        ],
        "DRAFT",
      ),
    ]);

    expect(badName.error?.status).toBe(422);
    expect(badName.error?.value).toMatchObject({
      type: "validation",
      property: "/translations/0/name",
      detail:
        "Use 3 to 100 lowercase letters, with single spaces between words. A product cannot be named new.",
    });
    expect(badPrice.error?.status).toBe(422);
    expect(badPrice.error?.value).toMatchObject({
      type: "validation",
      property: "/variants/11/prices/0/amount",
    });
  });

  it("derives its stock from its components, as their links and its quantities change", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const pack = await created([duo(a, b)]);
    expect(firstVariant(pack).available).toBe(5);
    expect(await listing(pack.id)).toMatchObject({
      stockState: "in",
      priceMin: 1200,
    });

    const owner = await read(b.productId);
    const { status } = await api.products({ id: b.productId }).patch(
      {
        inventories: {
          create: [
            {
              ref: "small",
              name: `small ${randomLowerString(8)}`,
              dimension: "COUNT",
              quantity: 3,
            },
          ],
          delete: [b.inventoryId],
        },
        variants: {
          update: [{ id: b.id, stock: [{ ref: "small", quantityPerUnit: 1 }] }],
        },
      },
      { headers: { "x-version": owner.version } },
    );
    expect(status).toBe(200);
    const relinked = await readPack(pack.id);
    expect(relinked.version).toBe(pack.version);
    expect(firstVariant(relinked).available).toBe(3);

    const [slot] = firstVariant(pack).slots;
    expectDefined(slot);
    const { data } = await patchPack(relinked, {
      variants: {
        update: [
          {
            id: firstVariant(pack).id,
            slots: { update: [{ id: slot.id, quantity: 5 }] },
          },
        ],
      },
    });
    expectDefined(data);
    expect(data.variants[0]?.available).toBe(2);

    const drained = await read(a.productId);
    const { status: drainedStatus } = await api
      .products({ id: a.productId })
      .patch(
        { inventories: { update: [{ id: a.inventoryId, adjust: -10 }] } },
        { headers: { "x-version": drained.version } },
      );
    expect(drainedStatus).toBe(200);
    expect(firstVariant(await readPack(pack.id)).available).toBe(0);
    expect(await listing(pack.id)).toMatchObject({ stockState: "out" });
    await expectNoDrift(testDb);
  });

  it("is low while a stock it draws on is low, and back in once restocked", async () => {
    const [a, b] = await Promise.all([
      createTestVariant(testDb, { price: 400, stock: 10, lowStockAt: 3 }),
      component(700, 8),
    ]);
    const pack = await created([duo(a, b)]);
    const state = async () => {
      const [admin, shop, page] = await Promise.all([
        api.products.get({
          query: { locale: LOCALE, kind: "BUNDLE", stock: "low", take: 100 },
        }),
        visitor.products.get({
          query: { locale: LOCALE, kind: "BUNDLE", take: 100 },
        }),
        visitor.products({ id: pack.id }).get({ query: { locale: LOCALE } }),
      ]);
      return {
        flagged: admin.data?.some(({ id }) => id === pack.id),
        listed: shop.data?.find(({ id }) => id === pack.id)?.stockState,
        shown: page.data?.variants[0]?.stockState,
      };
    };
    const low = { flagged: true, listed: "low", shown: "low" } as const;
    const stocked = { flagged: false, listed: "in", shown: "in" } as const;
    expect(await state()).toEqual(stocked);

    const { error } = await inventoriesApi
      .inventories({ id: a.inventoryId })
      .patch({ adjust: -8 });
    expect(error).toBeNull();
    expect(await state()).toEqual(low);
    await expectNoDrift(testDb);

    const owner = await read(a.productId);
    const { error: restocked } = await api
      .products({ id: owner.id })
      .patch(
        { inventories: { update: [{ id: a.inventoryId, adjust: 8 }] } },
        { headers: { "x-version": owner.version } },
      );
    expect(restocked).toBeNull();
    expect(await state()).toEqual(stocked);

    const { error: raised } = await inventoriesApi
      .inventories({ id: a.inventoryId })
      .patch({ lowStockAt: 20 });
    expect(raised).toBeNull();
    expect(await state()).toEqual(low);
    await expectNoDrift(testDb);
  });

  it("shows a visitor a pack's contents without its internal stock fields", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const box = await createTestStock(testDb, { onHand: 4 });
    const variant = duo(a, b);
    const pack = await created([
      {
        ...variant,
        slots: [
          ...variant.slots,
          { quantity: 1, options: [{ inventoryId: box.id }] },
        ],
      },
    ]);
    const slug = pack.translations[LOCALE]?.slug;
    expectDefined(slug);
    const [byId, bySlug] = await Promise.all([
      visitor.products({ id: pack.id }).get({ query: { locale: LOCALE } }),
      visitor.products.slug({ slug }).get({ query: { locale: LOCALE } }),
    ]);
    for (const { data } of [byId, bySlug]) {
      expectDefined(data);
      const serialized = JSON.stringify(data);
      expect(serialized).not.toContain("inventoryId");
      expect(serialized).not.toContain("inventoryName");
      expect(data.variants).toMatchObject([
        {
          slots: [
            { options: [{ variantId: a.id }] },
            { options: [{ variantId: b.id }] },
            { quantity: 1, options: [{ name: box.name }] },
          ],
        },
      ]);
    }
  });

  it("filters the list by kind", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const pack = await created([duo(a, b)]);
    const listed = async (kind: ProductModel.productKind) => {
      const { data } = await api.products.get({
        query: { locale: LOCALE, kind, take: 100 },
      });
      expectDefined(data);
      return data;
    };
    const [packs, singles] = await Promise.all([
      listed("BUNDLE"),
      listed("SINGLE"),
    ]);
    expect(packs.map(({ id }) => id)).toContain(pack.id);
    expect(packs.every((product) => product.kind === "BUNDLE")).toBe(true);
    expect(singles.map(({ id }) => id)).not.toContain(pack.id);

    const { data: shop } = await visitor.products.get({
      query: { locale: LOCALE, kind: "SINGLE", take: 100 },
    });
    expectDefined(shop);
    expect(shop.map(({ id }) => id)).not.toContain(pack.id);
    expect(shop.every((product) => product.kind === "SINGLE")).toBe(true);
  });

  it("counts products and packs in the kind facet, with every filter but kind", async () => {
    const word = randomLowerString(12);
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const { error } = await api.products.post({
      kind: "BUNDLE",
      translations: translated(`pack ${word}`),
      status: "DRAFT",
      images: [{ position: 0, file: file(cumin) }],
      variants: [duo(a, b)],
    });
    expect(error).toBeNull();

    const [all, singles, published] = await Promise.all([
      api.products.facets.get({ query: { locale: LOCALE, name: word } }),
      api.products.facets.get({
        query: { locale: LOCALE, name: word, kind: "SINGLE" },
      }),
      api.products.facets.get({
        query: { locale: LOCALE, name: word, status: "PUBLISHED" },
      }),
    ]);

    expect(all.data?.kind).toEqual({ ALL: 1, SINGLE: 0, BUNDLE: 1 });
    expect(singles.data).toMatchObject({
      kind: { ALL: 1, SINGLE: 0, BUNDLE: 1 },
      status: { ALL: 0 },
    });
    expect(published.data?.kind).toEqual({ ALL: 0, SINGLE: 0, BUNDLE: 0 });
  });

  it("lists only the asked products, with the pieces of a pack's smallest variant", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const pack = await created([
      duo(a, b),
      {
        prices: priced(300),
        names: named("solo box"),
        slots: [{ quantity: 1, options: [{ variantId: a.id }] }],
      },
    ]);

    const { data, error } = await api.products.get({
      query: { locale: LOCALE, ids: [pack.id, a.productId] },
    });

    expect(error).toBeNull();
    expect(
      data
        ?.map(({ id, pieces }) => ({ id, pieces }))
        .sort((x, y) => x.id.localeCompare(y.id)),
    ).toEqual(
      [
        { id: pack.id, pieces: 1 },
        { id: a.productId, pieces: null },
      ].sort((x, y) => x.id.localeCompare(y.id)),
    );
  });

  it("adds, changes and removes slots and options", async () => {
    const [a, b, c] = await Promise.all([
      component(400, 10),
      component(700, 8),
      component(300, 6),
    ]);
    const box = await createTestStock(testDb, { onHand: 4 });
    const pack = await created([duo(a, b)]);
    const variant = firstVariant(pack);
    const [first, second] = variant.slots;
    expectDefined(first);
    expectDefined(second);
    const [option] = first.options;
    expectDefined(option);

    const { data, error } = await patchPack(pack, {
      variants: {
        update: [
          {
            id: variant.id,
            slots: {
              create: [{ quantity: 1, options: [{ inventoryId: box.id }] }],
              update: [
                {
                  id: first.id,
                  options: {
                    delete: [option.id],
                    create: [{ variantId: c.id }],
                  },
                },
              ],
              delete: [second.id],
            },
          },
        ],
      },
    });
    expect(error).toBeNull();
    expectDefined(data);
    expect(data.version).toBe(pack.version + 1);
    expect(data.variants).toMatchObject([
      {
        value: inList(2 * 300),
        available: 3,
        slots: [
          { id: first.id, quantity: 2, options: [{ variantId: c.id }] },
          {
            quantity: 1,
            position: 1,
            options: [{ inventoryId: box.id, inventoryName: box.name }],
          },
        ],
      },
    ]);
    expect(firstVariant(await readPack(pack.id)).slots).toHaveLength(2);
    await expectNoDrift(testDb);
  });

  it("reorders a variant's slots with the whole ordered slotIds", async () => {
    const [a, b, c] = await Promise.all([
      component(400, 10),
      component(700, 8),
      component(300, 6),
    ]);
    const box = await createTestStock(testDb, { onHand: 4 });
    const pack = await created([
      {
        ...duo(a, b),
        slots: [
          { quantity: 2, options: [{ variantId: a.id }] },
          { quantity: 1, options: [{ variantId: b.id }] },
          { quantity: 1, options: [{ variantId: c.id }] },
        ],
      },
    ]);
    const variant = firstVariant(pack);
    const [first, second, third] = variant.slots;
    expectDefined(first);
    expectDefined(second);
    expectDefined(third);

    const { data: swapped, error } = await patchPack(pack, {
      variants: {
        update: [{ id: variant.id, slotIds: [third.id, first.id, second.id] }],
      },
    });
    expect(error).toBeNull();
    expectDefined(swapped);
    expect(swapped.version).toBe(pack.version + 1);
    expect(
      firstVariant(await readPack(pack.id)).slots.map(({ id, position }) => [
        id,
        position,
      ]),
    ).toEqual([
      [third.id, 0],
      [first.id, 1],
      [second.id, 2],
    ]);

    const reordered = await readPack(pack.id);
    const { data, error: mixed } = await patchPack(reordered, {
      variants: {
        update: [
          {
            id: variant.id,
            slots: {
              create: [{ quantity: 1, options: [{ inventoryId: box.id }] }],
              delete: [first.id],
            },
            slotIds: [second.id, third.id],
          },
        ],
      },
    });
    expect(mixed).toBeNull();
    expectDefined(data);
    const after = firstVariant(await readPack(pack.id));
    expect(after.slots).toMatchObject([
      { id: second.id, position: 0, options: [{ variantId: b.id }] },
      { id: third.id, position: 1, options: [{ variantId: c.id }] },
      { position: 2, options: [{ inventoryId: box.id }] },
    ]);
    expect(after.available).toBe(4);
    await expectNoDrift(testDb);
  });

  it("refuses slotIds that do not list each kept slot exactly once", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const pack = await created([duo(a, b)]);
    const variant = firstVariant(pack);
    const [first, second] = variant.slots;
    expectDefined(first);
    expectDefined(second);
    const order = (slotIds: string[], removed: string[] = []) =>
      patchPack(pack, {
        variants: {
          update: [
            {
              id: variant.id,
              slotIds,
              ...(removed.length ? { slots: { delete: removed } } : {}),
            },
          ],
        },
      });
    const missing = crypto.randomUUID();
    const [unknown, partial, deleted, repeated, same] = await Promise.all([
      order([second.id, first.id, missing]),
      order([second.id]),
      order([second.id, first.id], [first.id]),
      order([second.id, second.id]),
      order([first.id, second.id]),
    ]);
    expect(unknown.error?.status).toBe(422);
    expect(
      unknown.error?.status === 422 &&
        unknown.error.value.code === "PATCH_REJECTED"
        ? unknown.error.value.details.problems
        : [],
    ).toEqual([
      expect.objectContaining({
        code: "BUNDLE_SLOT_NOT_FOUND",
        ids: [missing],
      }),
    ]);
    for (const refused of [partial, deleted]) {
      expect(refused.error?.status).toBe(400);
      expect(refused.error?.value).toMatchObject({ code: "INVALID_BUNDLE" });
    }
    expect(repeated.error?.status).toBe(422);
    expect(same.error).toBeNull();
    expect(same.data).toMatchObject({ version: pack.version });
    expect(await readPack(pack.id)).toEqual(pack);

    const single = await component(500, 3);
    const product = await read(single.productId);
    const { error } = await api
      .products({ id: product.id })
      .patch(
        { variants: { update: [{ id: single.id, slotIds: [] }] } },
        { headers: { "x-version": product.version } },
      );
    expect(error?.value).toMatchObject({ code: "VARIANT_KIND_MISMATCH" });
  });

  it("keeps 1 to MAX_BUNDLE_SLOTS slots per variant, at least one option per slot, and a variant", async () => {
    const [a, b, c] = await Promise.all([
      component(400, 10),
      component(700, 8),
      component(300, 6),
    ]);
    const pack = await created([duo(a, b)]);
    const variant = firstVariant(pack);
    const [first, second] = variant.slots;
    expectDefined(first);
    expectDefined(second);
    const [option] = first.options;
    expectDefined(option);
    const slots = (slotOps: ProductModel.slotOperations) => ({
      variants: { update: [{ id: variant.id, slots: slotOps }] },
    });
    const invalid = { status: 400, value: { code: "INVALID_BUNDLE" } };

    const refusals: [ProductModel.patchBody, object][] = [
      [slots({ delete: [first.id, second.id] }), invalid],
      [
        slots({
          create: Array.from({ length: MAX_BUNDLE_SLOTS - 1 }, () => ({
            quantity: 1,
            options: [{ variantId: c.id }],
          })),
        }),
        invalid,
      ],
      [
        slots({
          update: [
            { id: first.id, options: { create: [{ variantId: a.id }] } },
          ],
        }),
        {
          status: 422,
          value: {
            code: "PATCH_REJECTED",
            details: {
              problems: [{ code: "BUNDLE_OPTION_DUPLICATE", ids: [a.id] }],
            },
          },
        },
      ],
      [
        slots({
          update: [{ id: first.id, options: { delete: [option.id] } }],
        }),
        invalid,
      ],
      [
        { variants: { delete: [variant.id] } },
        {
          status: 400,
          value: {
            code: "VARIANTS_VALIDATION_FAILED",
            details: { subErrors: [{ code: "VARIANT_COUNT_OUT_OF_RANGE" }] },
          },
        },
      ],
    ];
    for (const [body, refused] of refusals) {
      // biome-ignore lint/performance/noAwaitInLoops: each edit reads the same version
      const { error } = await patchPack(pack, body);
      expect(error).toMatchObject(refused);
    }
    expect(await readPack(pack.id)).toEqual(pack);
  });

  it("keeps the pack's stock exact while it and its components change at once", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const pack = await created([duo(a, b)]);
    const variant = firstVariant(pack);
    const [slot] = variant.slots;
    expectDefined(slot);
    const [first, second] = await Promise.all([
      read(a.productId),
      read(b.productId),
    ]);

    const outcomes = await Promise.all([
      api.products({ id: b.productId }).patch(
        {
          inventories: {
            create: [
              {
                ref: "small",
                name: `small ${randomLowerString(8)}`,
                dimension: "COUNT",
                quantity: 3,
              },
            ],
            delete: [b.inventoryId],
          },
          variants: {
            update: [
              { id: b.id, stock: [{ ref: "small", quantityPerUnit: 1 }] },
            ],
          },
        },
        { headers: { "x-version": second.version } },
      ),
      api
        .products({ id: a.productId })
        .patch(
          { inventories: { update: [{ id: a.inventoryId, adjust: -4 }] } },
          { headers: { "x-version": first.version } },
        ),
      patchPack(pack, {
        variants: {
          update: [
            {
              id: variant.id,
              slots: { update: [{ id: slot.id, quantity: 3 }] },
            },
          ],
        },
      }),
    ]);
    expect(outcomes.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(firstVariant(await readPack(pack.id)).available).toBe(2);
    await expectNoDrift(testDb);
  });

  it("changes nothing for an empty edit, and keeps the version", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const pack = await created([duo(a, b)]);
    const variant = firstVariant(pack);
    for (const body of [
      {},
      { variants: {} },
      {
        variants: {
          update: [
            { id: variant.id, prices: { update: priced(priceOf(variant)) } },
          ],
        },
      },
      {
        variants: {
          update: [{ id: variant.id, slots: { create: [], delete: [] } }],
        },
      },
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: each edit reads the same version
      const { data, error } = await patchPack(pack, body);
      expect(error).toBeNull();
      expect(data).toMatchObject({ version: pack.version });
    }
  });

  it("lists every reference of one patch that does not resolve", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const pack = await created([duo(a, b)]);
    const variant = firstVariant(pack);
    const [slot] = variant.slots;
    expectDefined(slot);
    const missing = crypto.randomUUID();
    const { error } = await patchPack(pack, {
      variants: {
        update: [
          {
            id: variant.id,
            slots: {
              create: [{ quantity: 1, options: [{ variantId: missing }] }],
              update: [
                { id: missing, quantity: 3 },
                {
                  id: slot.id,
                  options: { update: [{ id: missing, priceDelta: 10 }] },
                },
              ],
            },
          },
          { id: missing, prices: { update: priced(10) } },
        ],
      },
    });
    expect(error?.status).toBe(422);
    const problems =
      error?.status === 422 && error.value.code === "PATCH_REJECTED"
        ? error.value.details.problems
        : [];
    expect(problems.map(({ code }) => code).toSorted()).toEqual([
      "BUNDLE_COMPONENT_NOT_FOUND",
      "BUNDLE_OPTION_NOT_FOUND",
      "BUNDLE_SLOT_NOT_FOUND",
      "PRODUCT_VARIANT_NOT_FOUND",
    ]);
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "BUNDLE_COMPONENT_NOT_FOUND",
          ids: [missing],
        }),
      ]),
    );
    expect(await readPack(pack.id)).toEqual(pack);
  });

  it("never puts a pack inside a pack", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const inner = await created([duo(a, b)]);
    const innerVariant = firstVariant(inner);

    const { error: posted } = await postPack([duo(a, innerVariant)]);
    expect(posted?.status).toBe(422);
    expect(JSON.stringify(posted?.value)).toContain("BUNDLE_IN_BUNDLE");

    const { error: patched } = await patchPack(inner, {
      variants: {
        update: [
          {
            id: innerVariant.id,
            slots: {
              create: [
                { quantity: 1, options: [{ variantId: innerVariant.id }] },
              ],
            },
          },
        ],
      },
    });
    expect(patched?.status).toBe(422);
    const problems =
      patched?.status === 422 && patched.value.code === "PATCH_REJECTED"
        ? patched.value.details.problems
        : [];
    expect(problems).toEqual([
      expect.objectContaining({
        code: "BUNDLE_IN_BUNDLE",
        ids: [innerVariant.id],
      }),
    ]);
  });

  it("keeps a product's kind, and a pack without a category", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const pack = await created([duo(a, b)]);
    const single = await read(a.productId);
    const category = await createTestCategory({ testDb });

    const { error: kind } = await api
      .products({ id: single.id })
      .patch({ kind: "BUNDLE" } as ProductModel.patchBody, {
        headers: { "x-version": single.version },
      });
    expect(kind?.status).toBe(422);
    expect(await read(single.id)).toEqual(single);

    const { error: categorized } = await patchPack(pack, {
      categoryId: category.id,
    });
    expect(categorized).toMatchObject({
      status: 400,
      value: { code: "INVALID_BUNDLE", field: "categoryId" },
    });

    const box = await createTestStock(testDb, { onHand: 4 });
    for (const body of [
      {
        inventories: {
          create: [
            { ref: "box", name: "gift box", dimension: "COUNT", quantity: 3 },
          ],
        },
        variants: {
          create: [
            {
              prices: priced(100),
              attributeValueIds: [],
              stock: [{ ref: "box", quantityPerUnit: 1 }],
            },
          ],
        },
      },
      { inventories: { update: [{ id: box.id, adjust: 1 }] } },
      { inventories: { delete: [box.id] } },
      { inventories: { release: [a.inventoryId] } },
    ] satisfies ProductModel.patchBody[]) {
      // biome-ignore lint/performance/noAwaitInLoops: each edit reads the same version
      const { error: stockedPack } = await patchPack(pack, body);
      expect(stockedPack).toMatchObject({
        status: 400,
        value: { code: "INVALID_BUNDLE", field: "inventories" },
      });
    }
    const { data: unstocked } = await patchPack(pack, {
      inventories: { create: [], update: [], delete: [], release: [] },
    });
    expect(unstocked).toMatchObject({ version: pack.version });
    expect(await readPack(pack.id)).toEqual(pack);

    const { status: postedWithCategory } = await api.products.post({
      kind: "BUNDLE",
      categoryId: category.id,
      translations: translated(`pack ${randomLowerString(8)}`),
      status: "DRAFT",
      images: [{ position: 0, file: file(cumin) }],
      variants: [duo(a, b)],
    } as unknown as ProductModel.bundlePostBody);
    expect(postedWithCategory).toBe(422);

    const { error: stocked } = await patchPack(pack, {
      variants: {
        update: [
          {
            id: firstVariant(pack).id,
            stock: [{ inventoryId: a.inventoryId, quantityPerUnit: 1 }],
          },
        ],
      },
    });
    expect(stocked).toMatchObject({
      status: 400,
      value: { code: "VARIANT_KIND_MISMATCH" },
    });

    const { error: renamedVariant } = await api
      .products({ id: single.id })
      .patch(
        {
          variants: {
            update: [{ id: a.id, names: { create: named("odd name") } }],
          },
        },
        { headers: { "x-version": single.version } },
      );
    expect(renamedVariant).toMatchObject({
      status: 400,
      value: { code: "VARIANT_KIND_MISMATCH" },
    });
  });

  it("moves names between pack variants in a single PATCH", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const pack = await created([
      { ...duo(a, b), names: named("small") },
      { ...duo(b, a), names: named("large") },
    ]);
    const [small, large] = pack.variants;
    expectDefined(small);
    expectDefined(large);
    const rename = (id: string, name: string) => ({
      id,
      names: { update: named(name) },
    });

    const { data: chained, error } = await patchPack(pack, {
      variants: {
        update: [rename(small.id, "large"), rename(large.id, "deluxe")],
      },
    });
    expect(error).toBeNull();
    expectDefined(chained);
    const moved = await readPack(pack.id);
    expect(moved.variants).toMatchObject([
      { id: small.id, names: { [LOCALE]: "large" } },
      { id: large.id, names: { [LOCALE]: "deluxe" } },
    ]);

    const { error: swapped } = await patchPack(moved, {
      variants: {
        update: [rename(small.id, "deluxe"), rename(large.id, "large")],
      },
    });
    expect(swapped).toBeNull();
    const traded = await readPack(pack.id);
    expect(traded.variants).toMatchObject([
      { id: small.id, names: { [LOCALE]: "deluxe" } },
      { id: large.id, names: { [LOCALE]: "large" } },
    ]);

    const { error: taken } = await patchPack(traded, {
      variants: { update: [rename(small.id, "large")] },
    });
    expect(taken).toMatchObject({
      status: 409,
      value: { code: "BUNDLE_VARIANT_NAME_ALREADY_EXISTS" },
    });
  });

  it("renames pack variants in a bulk edit", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const [first, second] = await Promise.all([
      created([
        { ...duo(a, b), names: named("small") },
        { ...duo(b, a), names: named("large") },
      ]),
      created([duo(a, b)]),
    ]);
    const [small, large] = first.variants;
    expectDefined(small);
    expectDefined(large);
    const single = await read(a.productId);
    const rename = (id: string, name: string) => ({
      id,
      names: { update: named(name) },
    });

    const { error: refused } = await api.products.bulk.patch({
      products: [
        {
          id: first.id,
          version: first.version,
          variants: { update: [rename(small.id, "large")] },
        },
        {
          id: second.id,
          version: second.version,
          variants: { update: [rename(small.id, "spare")] },
        },
        {
          id: single.id,
          version: single.version,
          variants: { update: [rename(a.id, "loose")] },
        },
      ],
    });
    expect(refused).toMatchObject({
      status: 422,
      value: {
        code: "BULK_PRODUCTS_REJECTED",
        details: {
          products: expect.arrayContaining(
            [
              { id: first.id, code: "BUNDLE_VARIANT_NAME_ALREADY_EXISTS" },
              { id: second.id, code: "PRODUCT_VARIANT_NOT_FOUND" },
              { id: single.id, code: "VARIANT_KIND_MISMATCH" },
            ].map(expect.objectContaining),
          ),
        },
      },
    });

    const { error } = await api.products.bulk.patch({
      products: [
        {
          id: first.id,
          version: first.version,
          variants: {
            update: [rename(small.id, "large"), rename(large.id, "small")],
          },
        },
      ],
    });
    expect(error).toBeNull();
    expect(await readPack(first.id)).toMatchObject({
      version: first.version + 1,
      variants: [
        { id: small.id, names: { [LOCALE]: "large" } },
        { id: large.id, names: { [LOCALE]: "small" } },
      ],
    });
  });

  it("keeps a product in the shop while a pack holds it", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const pack = await created([duo(a, b)]);
    const single = await read(a.productId);
    const route = api.products({ id: single.id });
    const options = { headers: { "x-version": single.version } };

    for (const status of ["ARCHIVED", "DRAFT"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each status reads the same version
      const { error } = await route.patch({ status }, options);
      expect(error).toMatchObject({
        status: 409,
        value: { code: "PRODUCT_IN_BUNDLE", ids: [pack.id] },
      });
    }
    for (const status of ["ARCHIVED", "DRAFT"] as const) {
      // biome-ignore lint/performance/noAwaitInLoops: each status reads the same version
      const { error: bulk } = await api.products.bulk.patch({
        products: [{ id: single.id, version: single.version, status }],
      });
      expect(bulk).toMatchObject({
        status: 422,
        value: {
          code: "BULK_PRODUCTS_REJECTED",
          details: {
            products: [{ id: single.id, code: "PRODUCT_IN_BUNDLE" }],
          },
        },
      });
    }
    const { error: deleted } = await route.delete();
    expect(deleted).toMatchObject({
      status: 409,
      value: { code: "PRODUCT_IN_BUNDLE", ids: [pack.id] },
    });

    const { status: together } = await api.products.bulk.patch({
      products: [
        { id: single.id, version: single.version, status: "ARCHIVED" },
        { id: pack.id, version: pack.version, status: "ARCHIVED" },
      ],
    });
    expect(together).toBe(200);
    const { error: stillHeld } = await route.delete();
    expect(stillHeld).toMatchObject({
      status: 409,
      value: { code: "PRODUCT_IN_BUNDLE" },
    });
    await expectNoDrift(testDb);
  });

  it("publishes a pack only once every product it holds is published", async () => {
    const [a, b] = await Promise.all([
      component(400, 10),
      component(700, 8, "DRAFT"),
    ]);
    const { error: posted } = await postPack([duo(a, b)]);
    expect(posted).toMatchObject({
      status: 409,
      value: { code: "BUNDLE_COMPONENT_UNPUBLISHED", ids: [b.productId] },
    });

    const pack = await created([duo(a, b)], "DRAFT");
    const { error: patched } = await patchPack(pack, { status: "PUBLISHED" });
    expect(patched).toMatchObject({
      status: 409,
      value: { code: "BUNDLE_COMPONENT_UNPUBLISHED", ids: [b.productId] },
    });
    const { error: bulk } = await api.products.bulk.patch({
      products: [{ id: pack.id, version: pack.version, status: "PUBLISHED" }],
    });
    expect(bulk).toMatchObject({
      status: 422,
      value: {
        details: {
          products: [{ id: pack.id, code: "BUNDLE_COMPONENT_UNPUBLISHED" }],
        },
      },
    });

    const held = await read(b.productId);
    const { status } = await api.products.bulk.patch({
      products: [
        { id: pack.id, version: pack.version, status: "PUBLISHED" },
        { id: held.id, version: held.version, status: "PUBLISHED" },
      ],
    });
    expect(status).toBe(200);
    expect(await readPack(pack.id)).toMatchObject({ status: "PUBLISHED" });
    expect(await read(held.id)).toMatchObject({ status: "PUBLISHED" });
  });

  it("refuses to delete a variant or a stock a pack holds", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const spare = await insertVariant(testDb.db, {
      productId: b.productId,
      price: 900,
      sku: crypto.randomUUID(),
    });
    const box = await createTestStock(testDb, { onHand: 4 });
    await created([
      {
        ...duo(a, b),
        slots: [
          { quantity: 1, options: [{ variantId: b.id }] },
          { quantity: 1, options: [{ inventoryId: box.id }] },
        ],
      },
    ]);
    expect(spare.productId).toBe(b.productId);

    const owner = await read(b.productId);
    const { error: variant } = await api.products({ id: b.productId }).patch(
      {
        inventories: { delete: [b.inventoryId] },
        variants: { delete: [b.id] },
      },
      { headers: { "x-version": owner.version } },
    );
    expect(variant).toMatchObject({
      status: 409,
      value: { code: "VARIANT_IN_BUNDLE" },
    });

    const { error: stock } = await inventoriesApi
      .inventories({ id: box.id })
      .delete();
    expect(stock).toMatchObject({
      status: 409,
      value: { code: "STOCK_IN_BUNDLE" },
    });
    await expectNoDrift(testDb);
  });
});
