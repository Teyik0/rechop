import { describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { collectionRouter } from "@spice-world/server/modules/collections";
import { inventoryRouter } from "@spice-world/server/modules/inventories";
import { productsRouter } from "@spice-world/server/modules/products";
import type * as ProductModel from "@spice-world/server/modules/products/model";
import {
  adminView,
  INLINE_PICKS,
} from "@spice-world/server/modules/products/model";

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
const query = { locale: LOCALE };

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

const packBody = (
  variants: BundleVariant[],
  status: ProductModel.productStatus = "PUBLISHED",
) => ({
  kind: "BUNDLE" as const,
  translations: translated(`pack ${randomLowerString(8)}`),
  status,
  images: [{ position: 0, file: file(cumin) }],
  variants,
});

const collectionBody = (productIds: string[] = []) => ({
  handle: `choice-${randomLowerString(10)}`,
  translations: named("picks"),
  productIds,
});

const firstVariant = (pack: Bundle) => {
  const [variant] = pack.variants;
  expectDefined(variant);
  return variant;
};

describe.concurrent("Packs with choices", () => {
  it("creates slots of several options and of a collection, and reads them back", async () => {
    const [a, b, member] = await Promise.all([
      component(400, 10),
      component(700, 8),
      component(300, 5),
    ]);
    const box = await createTestStock(testDb, { onHand: 4 });
    const { data: collection, error: collectionError } =
      await collectionsApi.collections.post(collectionBody([member.productId]));
    expect(collectionError).toBeNull();
    expectDefined(collection);
    const { data: posted, error: postError } = await api.products.post(
      packBody([
        choiceBox([
          {
            quantity: 2,
            options: [
              { variantId: a.id },
              { variantId: b.id, priceDelta: 150 },
            ],
          },
          {
            quantity: 1,
            options: [{ collectionId: collection.id, priceDelta: 50 }],
          },
          { quantity: 1, options: [{ inventoryId: box.id }] },
        ]),
      ]),
    );
    expect(postError).toBeNull();
    expectDefined(posted);
    const { data: read, error: readError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(readError).toBeNull();
    expectDefined(read);
    const pack = adminView(read) as Bundle;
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

    const { data: shown, error: shownError } = await visitor
      .products({ id: pack.id })
      .get({ query });
    expect(shownError).toBeNull();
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
    const { data: posted, error: postError } = await api.products.post(
      packBody([
        choiceBox([
          { quantity: 2, options: [{ variantId: a.id }, { variantId: b.id }] },
        ]),
      ]),
    );
    expect(postError).toBeNull();
    expectDefined(posted);
    const { data: read, error: readError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(readError).toBeNull();
    expectDefined(read);
    const pack = adminView(read) as Bundle;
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
    const { error: retargeted } = await api
      .products({ id: pack.id })
      .patch(retarget, { headers: { "x-version": pack.version } });
    expect(retargeted?.status).toBe(422);

    const { data, error } = await api.products({ id: pack.id }).patch(
      {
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
      },
      { headers: { "x-version": pack.version } },
    );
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
    const { data: posted, error: postError } = await api.products.post(
      packBody([choiceBox([{ quantity: 1, options: [{ variantId: a.id }] }])]),
    );
    expect(postError).toBeNull();
    expectDefined(posted);
    const { data: read, error: readError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(readError).toBeNull();
    expectDefined(read);
    const pack = adminView(read) as Bundle;
    const variant = firstVariant(pack);
    const [slot] = variant.slots;
    expectDefined(slot);
    const missingCollection = crypto.randomUUID();
    const missingVariant = crypto.randomUUID();
    const { error } = await api.products({ id: pack.id }).patch(
      {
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
      },
      { headers: { "x-version": pack.version } },
    );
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
    const { data: unchanged, error: unchangedError } = await api
      .products({ id: pack.id })
      .get({ query });
    expect(unchangedError).toBeNull();
    expect(unchanged).toEqual(pack);
  });

  it("keeps a collection a pack slot offers until the option is gone", async () => {
    const member = await component(300, 5);
    const { data: collection, error: collectionError } =
      await collectionsApi.collections.post(collectionBody([member.productId]));
    expect(collectionError).toBeNull();
    expectDefined(collection);
    const { data: posted, error: postError } = await api.products.post(
      packBody([
        choiceBox([
          { quantity: 1, options: [{ collectionId: collection.id }] },
        ]),
      ]),
    );
    expect(postError).toBeNull();
    expectDefined(posted);
    const { data: read, error: readError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(readError).toBeNull();
    expectDefined(read);
    const pack = adminView(read) as Bundle;
    const { error: refused } = await collectionsApi
      .collections({ id: collection.id })
      .delete();
    expect(refused).toMatchObject({
      status: 409,
      value: { code: "COLLECTION_IN_BUNDLE" },
    });

    const variant = firstVariant(pack);
    const [slot] = variant.slots;
    const [option] = slot?.options ?? [];
    expectDefined(slot);
    expectDefined(option);
    const { error } = await api.products({ id: pack.id }).patch(
      {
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
      },
      { headers: { "x-version": pack.version } },
    );
    expect(error).toBeNull();
    const { error: deleteError, status } = await collectionsApi
      .collections({ id: collection.id })
      .delete();
    expect(deleteError).toBeNull();
    expect(status).toBe(200);
    await expectNoDrift(testDb);
  });

  it("stops counting a stock as drawn once its option, its slot, its variant or its pack is gone", async () => {
    const [a, b, kraft, metal, ribbon, tin] = await Promise.all([
      component(400, 10),
      component(700, 10),
      createTestStock(testDb),
      createTestStock(testDb),
      createTestStock(testDb),
      createTestStock(testDb),
    ]);
    const pick = {
      quantity: 1,
      options: [{ variantId: a.id }, { variantId: b.id }],
    };
    const { data: posted, error: postError } = await api.products.post(
      packBody([
        choiceBox([
          pick,
          {
            quantity: 1,
            options: [{ inventoryId: kraft.id }, { inventoryId: metal.id }],
          },
          { quantity: 2, options: [{ inventoryId: ribbon.id }] },
        ]),
        {
          ...choiceBox([
            pick,
            { quantity: 1, options: [{ inventoryId: tin.id }] },
          ]),
          names: named(`tin ${randomLowerString(6)}`),
        },
      ]),
    );
    expect(postError).toBeNull();
    expectDefined(posted);
    const usage = async (id: string) => {
      const { data, error } = await inventoriesApi.inventories({ id }).get();
      expect(error).toBeNull();
      expectDefined(data);
      return { maxPerUnit: data.maxPerUnit, selling: data.selling };
    };
    const drawn = { maxPerUnit: 1, selling: true };
    const idle = { maxPerUnit: null, selling: false };
    expect(
      await Promise.all([kraft, metal, ribbon, tin].map(({ id }) => usage(id))),
    ).toEqual([drawn, drawn, { maxPerUnit: 2, selling: true }, drawn]);

    const { data: read, error: readError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(readError).toBeNull();
    expectDefined(read);
    const pack = adminView(read) as Bundle;
    const [boxed, tinned] = pack.variants;
    expectDefined(boxed);
    expectDefined(tinned);
    const [, packaging, ribbons] = boxed.slots;
    expectDefined(packaging);
    expectDefined(ribbons);
    const metalOption = packaging.options.find(
      (option) => "inventoryId" in option && option.inventoryId === metal.id,
    );
    expectDefined(metalOption);
    const { error } = await api.products({ id: pack.id }).patch(
      {
        variants: {
          update: [
            {
              id: boxed.id,
              slots: {
                update: [
                  { id: packaging.id, options: { delete: [metalOption.id] } },
                ],
                delete: [ribbons.id],
              },
            },
          ],
          delete: [tinned.id],
        },
      },
      { headers: { "x-version": pack.version } },
    );
    expect(error).toBeNull();
    expect(
      await Promise.all([kraft, metal, ribbon, tin].map(({ id }) => usage(id))),
    ).toEqual([drawn, idle, idle, idle]);
    await expectNoDrift(testDb);

    const { error: deleteError } = await api.products({ id: pack.id }).delete();
    expect(deleteError).toBeNull();
    expect(await usage(kraft.id)).toEqual(idle);
    await expectNoDrift(testDb);
  });

  it("draws on its components' stock while fixed, not while it lets the customer choose", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const { data: posted, error: postError } = await api.products.post(
      packBody([choiceBox([{ quantity: 2, options: [{ variantId: a.id }] }])]),
    );
    expect(postError).toBeNull();
    expectDefined(posted);
    const { data: read, error: readError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(readError).toBeNull();
    expectDefined(read);
    const pack = adminView(read) as Bundle;
    expect(firstVariant(pack)).toMatchObject({ choice: false, available: 5 });
    const { data: fixedConsumers, error: fixedConsumersError } =
      await inventoriesApi
        .inventories({ id: a.inventoryId })
        .products.get({ query: {} });
    expect(fixedConsumersError).toBeNull();
    expect((fixedConsumers ?? []).map(({ productId }) => productId)).toContain(
      pack.id,
    );

    const variant = firstVariant(pack);
    const [slot] = variant.slots;
    expectDefined(slot);
    const { data: chosen, error } = await api.products({ id: pack.id }).patch(
      {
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
      },
      { headers: { "x-version": pack.version } },
    );
    expect(error).toBeNull();
    expectDefined(chosen);
    const { data: chosenRead, error: chosenReadError } = await api
      .products({ id: pack.id })
      .get({ query });
    expect(chosenReadError).toBeNull();
    expectDefined(chosenRead);
    const choice = adminView(chosenRead) as Bundle;
    expect(firstVariant(choice)).toMatchObject({
      choice: true,
      available: null,
      stockState: "in",
    });
    const { data: choiceConsumers, error: choiceConsumersError } =
      await inventoriesApi
        .inventories({ id: a.inventoryId })
        .products.get({ query: {} });
    expect(choiceConsumersError).toBeNull();
    expect(
      (choiceConsumers ?? []).map(({ productId }) => productId),
    ).not.toContain(pack.id);
    await expectNoDrift(testDb);

    const added = firstVariant(choice).slots[0]?.options.find(
      (option) => "variantId" in option && option.variantId === b.id,
    );
    expectDefined(added);
    const { error: back } = await api.products({ id: pack.id }).patch(
      {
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
      },
      { headers: { "x-version": choice.version } },
    );
    expect(back).toBeNull();
    const { data: backRead, error: backReadError } = await api
      .products({ id: pack.id })
      .get({ query });
    expect(backReadError).toBeNull();
    expectDefined(backRead);
    expect(firstVariant(adminView(backRead) as Bundle)).toMatchObject({
      choice: false,
      available: 5,
    });
    const { data: backConsumers, error: backConsumersError } =
      await inventoriesApi
        .inventories({ id: a.inventoryId })
        .products.get({ query: {} });
    expect(backConsumersError).toBeNull();
    expect((backConsumers ?? []).map(({ productId }) => productId)).toContain(
      pack.id,
    );
    await expectNoDrift(testDb);
  });

  it("is sellable while its options together fill each slot, and low once only low stocks do", async () => {
    const [a, b] = await Promise.all([
      component(400, 1, { lowStockAt: 1 }),
      component(700, 1),
    ]);
    const { data: posted, error: postError } = await api.products.post(
      packBody([
        choiceBox([
          { quantity: 2, options: [{ variantId: a.id }, { variantId: b.id }] },
        ]),
      ]),
    );
    expect(postError).toBeNull();
    expectDefined(posted);
    const { data: read, error: readError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(readError).toBeNull();
    expect(read?.stockState).toBe("low");

    const { error: emptyError } = await inventoriesApi
      .inventories({ id: b.inventoryId })
      .patch({ count: 0 });
    expect(emptyError).toBeNull();
    const { data: empty, error: emptyReadError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(emptyReadError).toBeNull();
    expectDefined(empty);
    expect(empty.stockState).toBe("out");
    expect(
      firstVariant(adminView(empty) as Bundle).slots[0]?.options,
    ).toMatchObject([{ stockState: "low" }, { stockState: "out" }]);

    const { error: restockError } = await inventoriesApi
      .inventories({ id: b.inventoryId })
      .patch({ count: 5 });
    expect(restockError).toBeNull();
    const { data: restocked, error: restockedError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(restockedError).toBeNull();
    expect(restocked?.stockState).toBe("in");

    const { error: lowError } = await inventoriesApi
      .inventories({ id: b.inventoryId })
      .patch({ count: 1 });
    expect(lowError).toBeNull();
    const { data: low, error: lowReadError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(lowReadError).toBeNull();
    expect(low?.stockState).toBe("low");
    await expectNoDrift(testDb);
  });

  it("refuses a pack whose choices add up to more units than a cart line can pick", async () => {
    const [a, b] = await Promise.all([component(400, 50), component(700, 50)]);
    const options = [{ variantId: a.id }, { variantId: b.id }];
    const { error } = await api.products.post(
      packBody([
        choiceBox([
          { quantity: 15, options },
          { quantity: 6, options },
        ]),
      ]),
    );
    expect(error).toMatchObject({
      status: 400,
      value: { code: "INVALID_BUNDLE" },
    });
    const { data: posted, error: postError } = await api.products.post(
      packBody([
        choiceBox([
          { quantity: 15, options },
          { quantity: 5, options },
        ]),
      ]),
    );
    expect(postError).toBeNull();
    expectDefined(posted);
  });

  it("lists the picks in stock before the sold out ones", async () => {
    const [sold, kept] = await Promise.all([
      component(300, 0),
      component(350, 4),
    ]);
    const { data: collection, error: collectionError } =
      await collectionsApi.collections.post(
        collectionBody([sold.productId, kept.productId]),
      );
    expect(collectionError).toBeNull();
    expectDefined(collection);
    const { data: posted, error: postError } = await api.products.post(
      packBody([
        choiceBox([
          { quantity: 1, options: [{ collectionId: collection.id }] },
        ]),
      ]),
    );
    expect(postError).toBeNull();
    expectDefined(posted);
    const { data: read, error: readError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(readError).toBeNull();
    expectDefined(read);
    expect(
      firstVariant(adminView(read) as Bundle).slots[0]?.options,
    ).toMatchObject([
      {
        variants: [
          { variantId: kept.id, stockState: "in" },
          { variantId: sold.id, stockState: "out" },
        ],
      },
    ]);
  });

  it("splits slots across the stocks they share, and is out when they need one stock twice", async () => {
    const [a, b] = await Promise.all([component(400, 1), component(700, 1)]);
    const cases = [
      {
        offers: [
          [a.id, b.id],
          [a.id, b.id],
        ],
        state: "in",
      },
      { offers: [[a.id], [a.id, b.id]], state: "in" },
      { offers: [[a.id], [a.id]], state: "out" },
    ] as const;
    const states = await Promise.all(
      cases.map(async ({ offers }) => {
        const { data: posted, error: postError } = await api.products.post(
          packBody([
            choiceBox(
              offers.map((ids) => ({
                quantity: 1,
                options: ids.map((variantId) => ({ variantId })),
              })),
            ),
          ]),
        );
        expect(postError).toBeNull();
        expectDefined(posted);
        const { data: read, error: readError } = await api
          .products({ id: posted.id })
          .get({ query });
        expect(readError).toBeNull();
        expectDefined(read);
        return [
          read.stockState,
          firstVariant(adminView(read) as Bundle).stockState,
        ];
      }),
    );
    expect(states).toEqual(cases.map(({ state }) => [state, state]));
    await expectNoDrift(testDb);
  });

  it("keeps a pack sellable while too many allocations stand between it and a proof it is out", async () => {
    const units = await Promise.all(
      Array.from({ length: 7 }, (_, index) => component(400 + index, 1)),
    );
    const pigeonholes = (count: number) =>
      choiceBox(
        Array.from({ length: count + 1 }, () => ({
          quantity: 1,
          options: units
            .slice(0, count)
            .map((unit) => ({ variantId: unit.id })),
        })),
      );
    const states = await Promise.all(
      [3, 7].map(async (count) => {
        const { data: posted, error: postError } = await api.products.post(
          packBody([pigeonholes(count)]),
        );
        expect(postError).toBeNull();
        expectDefined(posted);
        const { data: read, error: readError } = await api
          .products({ id: posted.id })
          .get({ query });
        expect(readError).toBeNull();
        expectDefined(read);
        return [
          read.stockState,
          firstVariant(adminView(read) as Bundle).stockState,
        ];
      }),
    );
    expect(states).toEqual([
      ["out", "out"],
      ["in", "in"],
    ]);
    await expectNoDrift(testDb);
  });

  it("counts a stock its options share once, and prices from the options a customer can pick", async () => {
    const [light, heavy] = await createSharedVariants(testDb, {
      quantity: 500,
      usages: [500, 500],
    });
    expectDefined(light);
    expectDefined(heavy);
    const { data: shared, error: sharedError } = await api.products.post(
      packBody([
        choiceBox([
          {
            quantity: 2,
            options: [{ variantId: light.id }, { variantId: heavy.id }],
          },
        ]),
      ]),
    );
    expect(sharedError).toBeNull();
    expectDefined(shared);
    const { data: sharedRead, error: sharedReadError } = await api
      .products({ id: shared.id })
      .get({ query });
    expect(sharedReadError).toBeNull();
    expect(sharedRead?.stockState).toBe("out");
    const { error: restockError } = await inventoriesApi
      .inventories({ id: light.inventoryId })
      .patch({ count: 1000 });
    expect(restockError).toBeNull();
    const { data: restocked, error: restockedError } = await api
      .products({ id: shared.id })
      .get({ query });
    expect(restockedError).toBeNull();
    expect(restocked?.stockState).toBe("in");

    const [fixed, member] = await Promise.all([
      component(400, 10),
      component(300, 10, { status: "DRAFT" }),
    ]);
    const { data: collection, error: collectionError } =
      await collectionsApi.collections.post(collectionBody([member.productId]));
    expect(collectionError).toBeNull();
    expectDefined(collection);
    const { data: priced, error: pricedError } = await api.products.post(
      packBody([
        choiceBox([
          {
            quantity: 1,
            options: [
              { variantId: fixed.id, priceDelta: 100 },
              { collectionId: collection.id },
            ],
          },
        ]),
      ]),
    );
    expect(pricedError).toBeNull();
    expectDefined(priced);
    const { data: pricedRead, error: pricedReadError } = await api
      .products({ id: priced.id })
      .get({ query });
    expect(pricedReadError).toBeNull();
    expect(pricedRead?.priceMin).toBe(1600);
    const { data: owner, error: ownerError } = await api
      .products({ id: member.productId })
      .get({ query });
    expect(ownerError).toBeNull();
    expectDefined(owner);
    const { error } = await api
      .products({ id: member.productId })
      .patch(
        { status: "PUBLISHED" },
        { headers: { "x-version": adminView(owner).version } },
      );
    expect(error).toBeNull();
    const { data: repriced, error: repricedError } = await api
      .products({ id: priced.id })
      .get({ query });
    expect(repricedError).toBeNull();
    expect(repriced?.priceMin).toBe(1500);
    await expectNoDrift(testDb);
  });

  it("pages through every pick of a collection, past the ones inlined in the pack", async () => {
    const [shared, extra] = await Promise.all([
      createSharedVariants(testDb, {
        quantity: 1,
        usages: Array.from({ length: 100 }, () => 1),
      }),
      component(900, 5),
    ]);
    const [fixed] = shared;
    expectDefined(fixed);
    const { data: collection, error: collectionError } =
      await collectionsApi.collections.post(
        collectionBody([fixed.productId, extra.productId]),
      );
    expect(collectionError).toBeNull();
    expectDefined(collection);
    const { data: posted, error: postError } = await api.products.post(
      packBody([
        choiceBox([
          { quantity: 1, options: [{ variantId: fixed.id }] },
          { quantity: 1, options: [{ collectionId: collection.id }] },
        ]),
      ]),
    );
    expect(postError).toBeNull();
    expectDefined(posted);
    const { data: read, error: readError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(readError).toBeNull();
    expectDefined(read);
    const variant = firstVariant(adminView(read) as Bundle);
    expect(variant.stockState).toBe("in");
    const [fixedOption] = variant.slots[0]?.options ?? [];
    const [picked] = variant.slots[1]?.options ?? [];
    expectDefined(fixedOption);
    expectDefined(picked);
    if (!("variants" in picked)) {
      throw new Error("The second slot offers a collection");
    }
    expect(picked.variants).toHaveLength(INLINE_PICKS);
    expect(picked.variants.map((pick) => pick.variantId)).not.toContain(
      extra.id,
    );

    const picks = api.products({ id: posted.id }).picks({
      optionId: picked.id,
    });
    const { data: first, error: firstError } = await picks.get({ query });
    expect(firstError).toBeNull();
    expectDefined(first);
    expect(first.picks).toHaveLength(100);
    expect(first.picks.slice(0, INLINE_PICKS)).toEqual(picked.variants);
    expectDefined(first.next);
    const { data: second, error: secondError } = await picks.get({
      query: { ...query, cursor: first.next },
    });
    expect(secondError).toBeNull();
    expect(second).toEqual({
      picks: [
        {
          variantId: extra.id,
          productId: extra.productId,
          productName: expect.any(Object),
          productSlug: expect.any(Object),
          productStatus: "PUBLISHED",
          productImage: null,
          label: null,
          sku: expect.any(String),
          price: 900,
          stockState: "in",
        },
      ],
      next: null,
    });

    const { data: small, error: smallError } = await picks.get({
      query: { ...query, take: 60 },
    });
    expect(smallError).toBeNull();
    expectDefined(small?.next);
    const { data: rest, error: restError } = await picks.get({
      query: { ...query, take: 60, cursor: small.next },
    });
    expect(restError).toBeNull();
    expect([...small.picks, ...(rest?.picks ?? [])]).toEqual([
      ...first.picks,
      ...(second?.picks ?? []),
    ]);
    expect(rest?.next).toBeNull();

    const { data: shown, error: shownError } = await visitor
      .products({ id: posted.id })
      .picks({ optionId: picked.id })
      .get({ query: { ...query, cursor: first.next } });
    expect(shownError).toBeNull();
    expect(shown?.picks).toMatchObject([
      { variantId: extra.id, productName: expect.any(String) },
    ]);

    const missing = await Promise.all([
      api
        .products({ id: posted.id })
        .picks({ optionId: fixedOption.id })
        .get({ query }),
      api
        .products({ id: posted.id })
        .picks({ optionId: Bun.randomUUIDv7() })
        .get({ query }),
      api
        .products({ id: Bun.randomUUIDv7() })
        .picks({ optionId: picked.id })
        .get({ query }),
      picks.get({ query: { ...query, cursor: "next" } }),
    ]);
    expect(missing.map(({ error }) => error?.status)).toEqual([
      404, 404, 404, 422,
    ]);
    expect(missing.map(({ error }) => error?.value)).toMatchObject([
      { code: "OPTION_NOT_FOUND" },
      { code: "OPTION_NOT_FOUND" },
      { code: "PRODUCT_NOT_FOUND" },
      {},
    ]);
    await expectNoDrift(testDb);
  });

  it("follows the stock of a collection's products", async () => {
    const [first, second] = await Promise.all([
      component(300, 1),
      component(350, 0),
    ]);
    const { data: collection, error: collectionError } =
      await collectionsApi.collections.post(
        collectionBody([first.productId, second.productId]),
      );
    expect(collectionError).toBeNull();
    expectDefined(collection);
    const { data: posted, error: postError } = await api.products.post(
      packBody([
        choiceBox([
          { quantity: 2, options: [{ collectionId: collection.id }] },
        ]),
      ]),
    );
    expect(postError).toBeNull();
    expectDefined(posted);
    const { data: read, error: readError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(readError).toBeNull();
    expect(read?.stockState).toBe("out");

    const { error: restockError } = await inventoriesApi
      .inventories({ id: second.inventoryId })
      .patch({ count: 1 });
    expect(restockError).toBeNull();
    const { data: restocked, error: restockedError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(restockedError).toBeNull();
    expect(restocked?.stockState).toBe("in");

    const { error: emptyError } = await inventoriesApi
      .inventories({ id: first.inventoryId })
      .patch({ count: 0 });
    expect(emptyError).toBeNull();
    const { data: empty, error: emptyReadError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(emptyReadError).toBeNull();
    expect(empty?.stockState).toBe("out");
    await expectNoDrift(testDb);
  });

  it("refreshes as products enter and leave a collection it offers, from either side", async () => {
    const [first, second, third] = await Promise.all([
      component(300, 3),
      component(350, 3),
      component(320, 3),
    ]);
    const { data: collection, error: collectionError } =
      await collectionsApi.collections.post(collectionBody());
    expect(collectionError).toBeNull();
    expectDefined(collection);
    const { data: posted, error: postError } = await api.products.post(
      packBody([
        choiceBox([
          { quantity: 1, options: [{ collectionId: collection.id }] },
        ]),
      ]),
    );
    expect(postError).toBeNull();
    expectDefined(posted);
    const { data: read, error: readError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(readError).toBeNull();
    expect(read?.stockState).toBe("out");

    const { error: added } = await collectionsApi
      .collections({ id: collection.id })
      .patch(
        { products: { add: [first.productId] } },
        { headers: { "x-version": collection.version } },
      );
    expect(added).toBeNull();
    const { data: joined, error: joinedError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(joinedError).toBeNull();
    expectDefined(joined);
    expect(joined.stockState).toBe("in");
    expect(
      firstVariant(adminView(joined) as Bundle).slots[0]?.options[0],
    ).toMatchObject({ variants: [{ variantId: first.id }] });

    const { data: owner, error: ownerError } = await api
      .products({ id: first.productId })
      .get({ query });
    expect(ownerError).toBeNull();
    expectDefined(owner);
    const { error: removed } = await api
      .products({ id: first.productId })
      .patch(
        { collections: { remove: [collection.id] } },
        { headers: { "x-version": adminView(owner).version } },
      );
    expect(removed).toBeNull();
    const { data: left, error: leftError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(leftError).toBeNull();
    expect(left?.stockState).toBe("out");

    const { data: secondOwner, error: secondOwnerError } = await api
      .products({ id: second.productId })
      .get({ query });
    expect(secondOwnerError).toBeNull();
    expectDefined(secondOwner);
    const { error: bulk } = await api.products.bulk.patch({
      products: [
        {
          id: second.productId,
          version: adminView(secondOwner).version,
          collections: { add: [collection.id] },
        },
      ],
    });
    expect(bulk).toBeNull();
    const { data: bulkJoined, error: bulkJoinedError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(bulkJoinedError).toBeNull();
    expect(bulkJoined?.stockState).toBe("in");

    const { data: current, error: currentError } = await collectionsApi
      .collections({ id: collection.id })
      .get();
    expect(currentError).toBeNull();
    expectDefined(current);
    const { error: replaced } = await collectionsApi
      .collections({ id: collection.id })
      .patch(
        { productIds: [third.productId] },
        { headers: { "x-version": current.version } },
      );
    expect(replaced).toBeNull();
    const { data: reordered, error: reorderedError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(reorderedError).toBeNull();
    expectDefined(reordered);
    expect(
      firstVariant(adminView(reordered) as Bundle).slots[0]?.options[0],
    ).toMatchObject({ variants: [{ variantId: third.id }] });

    const { error: gone } = await api
      .products({ id: third.productId })
      .delete();
    expect(gone).toBeNull();
    const { data: emptied, error: emptiedError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(emptiedError).toBeNull();
    expect(emptied?.stockState).toBe("out");
    await expectNoDrift(testDb);
  });

  it("offers only the published products of a collection, without blocking their status", async () => {
    const member = await component(300, 4, { status: "DRAFT" });
    const { data: collection, error: collectionError } =
      await collectionsApi.collections.post(collectionBody([member.productId]));
    expect(collectionError).toBeNull();
    expectDefined(collection);
    const { data: posted, error: postError } = await api.products.post(
      packBody([
        choiceBox([
          { quantity: 1, options: [{ collectionId: collection.id }] },
        ]),
      ]),
    );
    expect(postError).toBeNull();
    expectDefined(posted);
    const { data: read, error: readError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(readError).toBeNull();
    expect(read?.stockState).toBe("out");

    const { data: draft, error: draftError } = await api
      .products({ id: member.productId })
      .get({ query });
    expect(draftError).toBeNull();
    expectDefined(draft);
    const { error: publishError } = await api
      .products({ id: member.productId })
      .patch(
        { status: "PUBLISHED" },
        { headers: { "x-version": adminView(draft).version } },
      );
    expect(publishError).toBeNull();
    const { data: offered, error: offeredError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(offeredError).toBeNull();
    expectDefined(offered);
    expect(offered.stockState).toBe("in");
    expect(
      firstVariant(adminView(offered) as Bundle).slots[0]?.options[0],
    ).toMatchObject({ variants: [{ variantId: member.id }] });

    const { data: published, error: publishedError } = await api
      .products({ id: member.productId })
      .get({ query });
    expect(publishedError).toBeNull();
    expectDefined(published);
    const { error: archiveError } = await api
      .products({ id: member.productId })
      .patch(
        { status: "ARCHIVED" },
        { headers: { "x-version": adminView(published).version } },
      );
    expect(archiveError).toBeNull();
    const { data: withdrawn, error: withdrawnError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(withdrawnError).toBeNull();
    expectDefined(withdrawn);
    expect(withdrawn.stockState).toBe("out");
    expect(
      firstVariant(adminView(withdrawn) as Bundle).slots[0]?.options[0],
    ).toMatchObject({ variants: [] });

    const { data: owner, error: ownerError } = await api
      .products({ id: member.productId })
      .get({ query });
    expect(ownerError).toBeNull();
    expectDefined(owner);
    const { error: bulk } = await api.products.bulk.patch({
      products: [
        {
          id: member.productId,
          version: adminView(owner).version,
          status: "PUBLISHED",
        },
      ],
    });
    expect(bulk).toBeNull();
    const { data: republished, error: republishedError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(republishedError).toBeNull();
    expect(republished?.stockState).toBe("in");
    await expectNoDrift(testDb);
  });

  it("sells a bundleOnly variant through a published pack offering its collection", async () => {
    const member = await component(300, 4);
    const { data: owner, error: ownerError } = await api
      .products({ id: member.productId })
      .get({ query });
    expect(ownerError).toBeNull();
    expectDefined(owner);
    const { error } = await api
      .products({ id: member.productId })
      .patch(
        { variants: { update: [{ id: member.id, bundleOnly: true }] } },
        { headers: { "x-version": adminView(owner).version } },
      );
    expect(error).toBeNull();
    const unsoldQuery = {
      locale: LOCALE,
      bundleOnly: "unsold" as const,
      take: 100,
    };
    const { data: unsold, error: unsoldError } = await api.products.get({
      query: unsoldQuery,
    });
    expect(unsoldError).toBeNull();
    expect((unsold ?? []).some(({ id }) => id === member.productId)).toBe(true);

    const { data: collection, error: collectionError } =
      await collectionsApi.collections.post(collectionBody([member.productId]));
    expect(collectionError).toBeNull();
    expectDefined(collection);
    const { data: posted, error: postError } = await api.products.post(
      packBody([
        choiceBox([
          { quantity: 1, options: [{ collectionId: collection.id }] },
        ]),
      ]),
    );
    expect(postError).toBeNull();
    expectDefined(posted);
    const { data: read, error: readError } = await api
      .products({ id: posted.id })
      .get({ query });
    expect(readError).toBeNull();
    expectDefined(read);
    const { data: sold, error: soldError } = await api.products.get({
      query: unsoldQuery,
    });
    expect(soldError).toBeNull();
    expect((sold ?? []).some(({ id }) => id === member.productId)).toBe(false);
    expect(
      firstVariant(adminView(read) as Bundle).slots[0]?.options[0],
    ).toMatchObject({
      variants: [{ variantId: member.id }],
    });
    const { data: held, error: heldError } = await api
      .products({ id: member.productId })
      .get({ query });
    expect(heldError).toBeNull();
    expectDefined(held);
    const single = adminView(held);
    if (single.kind !== "SINGLE") {
      throw new Error("The member is a single product");
    }
    expect(single.variants[0]?.bundles).toMatchObject([
      { id: posted.id, status: "PUBLISHED" },
    ]);
    const { data: shown, error: shownError } = await visitor
      .products({ id: member.productId })
      .get({ query });
    expect(shownError).toBeNull();
    expect(shown).toMatchObject({ variants: [], bundles: [{ id: posted.id }] });
    await expectNoDrift(testDb);
  });

  it("keeps the status rules for a variant a choice slot names", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const { data: posted, error: postError } = await api.products.post(
      packBody([
        choiceBox([
          { quantity: 1, options: [{ variantId: a.id }, { variantId: b.id }] },
        ]),
      ]),
    );
    expect(postError).toBeNull();
    expectDefined(posted);
    const { data: owner, error: ownerError } = await api
      .products({ id: a.productId })
      .get({ query });
    expect(ownerError).toBeNull();
    expectDefined(owner);
    const { error } = await api
      .products({ id: a.productId })
      .patch(
        { status: "DRAFT" },
        { headers: { "x-version": adminView(owner).version } },
      );
    expect(error).toMatchObject({
      status: 409,
      value: { code: "PRODUCT_IN_BUNDLE" },
    });

    const draft = await component(500, 3, { status: "DRAFT" });
    const { error: unpublished } = await api.products.post(
      packBody([
        choiceBox([
          {
            quantity: 1,
            options: [{ variantId: a.id }, { variantId: draft.id }],
          },
        ]),
      ]),
    );
    expect(unpublished).toMatchObject({
      status: 409,
      value: { code: "BUNDLE_COMPONENT_UNPUBLISHED" },
    });
  });

  it("refuses a variant whose priciest choices would exceed the highest price", async () => {
    const [a, b] = await Promise.all([component(400, 10), component(700, 8)]);
    const { error } = await api.products.post(
      packBody([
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
      ]),
    );
    expect(error).toMatchObject({
      status: 400,
      value: { code: "INVALID_BUNDLE" },
    });
  });
});
