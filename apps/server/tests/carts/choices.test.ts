import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { cartRouter } from "@rechop/server/modules/carts";
import { collectionRouter } from "@rechop/server/modules/collections";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { eq } from "drizzle-orm";

import { inventoryTable } from "../../drizzle/schema";
import { priced, spiceWorldStoreId, termsId, testDb } from "../setup";
import {
  createSessionCookie,
  createTestStock,
  createTestVariant,
  delivery,
  expectDefined,
  expectNoDrift,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  payOrder,
  randomLowerString,
  sentSlots,
  shopPages,
  translated,
} from "../utils/helper";
import { shopperHeaders } from "../utils/shoppers";
import { recordPurges } from "../utils/storefront";

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const admin = treaty(productsRouter, { headers });
const collections = treaty(collectionRouter, { headers });
const inventories = treaty(inventoryRouter, { headers });
const cumin = `${import.meta.dir}/../public/cumin.webp`;
const query = { query: { locale: LOCALE } };

const shopper = async () =>
  treaty(cartRouter, { headers: await shopperHeaders() });

const collectionBody = (productIds: string[]) => ({
  handle: `picks-${randomLowerString(10)}`,
  translations: named("picks"),
  productIds,
});

type ProductRead = NonNullable<
  Awaited<ReturnType<ReturnType<typeof admin.products>["get"]>>["data"]
>;

const packOf = (product: ProductRead) => {
  const pack = product;
  if (pack.kind !== "BUNDLE") {
    throw new Error("Expected a pack");
  }
  return pack;
};

const reservedOf = async (inventoryId: string) => {
  const [stock] = await testDb.db
    .select({ reserved: inventoryTable.reserved })
    .from(inventoryTable)
    .where(eq(inventoryTable.id, inventoryId));
  return stock?.reserved;
};

const packStock = async () => {
  const [a, b, m1, m2] = await Promise.all([
    createTestVariant(testDb, { price: 400, stock: 20 }),
    createTestVariant(testDb, { price: 700, stock: 20 }),
    createTestVariant(testDb, { price: 300, stock: 20 }),
    createTestVariant(testDb, { price: 350, stock: 20 }),
  ]);
  const box = await createTestStock(testDb, { onHand: 20 });
  return { a, b, m1, m2, box };
};

type PackStock = Awaited<ReturnType<typeof packStock>>;

const packBody = (
  { a, b, box }: PackStock,
  collectionId: string,
): ProductModel.postBody => ({
  kind: "BUNDLE",
  translations: translated(`pack ${randomLowerString(8)}`),
  status: "PUBLISHED",
  images: [{ position: 0, file: file(cumin) }],
  variants: [
    {
      prices: priced(1500),
      names: named("choice box"),
      slots: [
        {
          quantity: 2,
          options: [
            { variantId: a.id },
            { variantId: b.id, surcharges: priced(150) },
          ],
        },
        {
          quantity: 1,
          options: [{ collectionId, surcharges: priced(50) }],
        },
        { quantity: 1, options: [{ inventoryId: box.id }] },
      ],
    },
  ],
});

const setupOf = <Collection>(
  stock: PackStock,
  collection: Collection,
  product: ProductRead,
) => {
  const pack = packOf(product);
  const [variant] = pack.variants;
  expectDefined(variant);
  const [first, second, boxed] = variant.slots;
  expectDefined(first);
  expectDefined(second);
  expectDefined(boxed);
  const optionOf = (variantId: string) => {
    const option = first.options.find(
      (one) => "variantId" in one && one.variantId === variantId,
    );
    expectDefined(option);
    return option.id;
  };
  const [picks] = second.options;
  expectDefined(picks);
  return {
    ...stock,
    pack,
    variant,
    collection,
    slots: { first, second, boxed },
    options: {
      a: optionOf(stock.a.id),
      b: optionOf(stock.b.id),
      picks: picks.id,
    },
  };
};

type Setup = ReturnType<typeof setupOf>;

const chosen = (
  { variant, options }: Setup,
  first: { a?: number; b?: number },
  picked: string,
  quantity = 1,
) => ({
  variantId: variant.id,
  quantity,
  selections: [
    ...(first.a ? [{ optionId: options.a, quantity: first.a }] : []),
    ...(first.b ? [{ optionId: options.b, quantity: first.b }] : []),
    { optionId: options.picks, variantId: picked, quantity: 1 },
  ],
});

describe.concurrent("cart choices", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  test("prices each set of choices of a pack as its own line", async () => {
    const setupStock = await packStock();
    const { data: setupCollection, error: setupCollectionError } =
      await collections.collections.post(
        collectionBody([setupStock.m1.productId, setupStock.m2.productId]),
      );
    expect(setupCollectionError).toBeNull();
    expectDefined(setupCollection);
    const { data: setupPosted, error: setupPostError } =
      await admin.products.post(packBody(setupStock, setupCollection.id));
    expect(setupPostError).toBeNull();
    expectDefined(setupPosted);
    const { data: setupRead, error: setupReadError } = await admin
      .products({ id: setupPosted.id })
      .get(query);
    expect(setupReadError).toBeNull();
    expectDefined(setupRead);
    const setup = setupOf(setupStock, setupCollection, setupRead);
    const api = await shopper();
    const first = chosen(setup, { a: 1, b: 1 }, setup.m1.id, 2);
    const { data, error } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post(
        { items: [first, chosen(setup, { a: 2 }, setup.m2.id)] },
        query,
      );
    expect(error).toBeNull();
    expect(data).toMatchObject({
      lines: [
        {
          variantId: setup.variant.id,
          quantity: 2,
          unitPrice: 1500 + 150 + 50,
          totalPrice: 2 * 1700,
          issue: null,
          selections: expect.arrayContaining([
            {
              slotId: setup.slots.first.id,
              optionId: setup.options.a,
              variantId: null,
              quantity: 1,
              name: expect.any(String),
              variantName: null,
              surcharge: 0,
            },
            expect.objectContaining({
              optionId: setup.options.b,
              quantity: 1,
              surcharge: 150,
            }),
            expect.objectContaining({
              slotId: setup.slots.second.id,
              optionId: setup.options.picks,
              variantId: setup.m1.id,
              surcharge: 50,
            }),
          ]),
        },
        { quantity: 1, unitPrice: 1550, issue: null },
      ],
      blockedBy: null,
    });
    await expectNoDrift(testDb);
  });

  test("quotes a cart with choices, and flags the incomplete ones", async () => {
    const setupStock = await packStock();
    const { data: setupCollection, error: setupCollectionError } =
      await collections.collections.post(
        collectionBody([setupStock.m1.productId, setupStock.m2.productId]),
      );
    expect(setupCollectionError).toBeNull();
    expectDefined(setupCollection);
    const { data: setupPosted, error: setupPostError } =
      await admin.products.post(packBody(setupStock, setupCollection.id));
    expect(setupPostError).toBeNull();
    expectDefined(setupPosted);
    const { data: setupRead, error: setupReadError } = await admin
      .products({ id: setupPosted.id })
      .get(query);
    expect(setupReadError).toBeNull();
    expectDefined(setupRead);
    const setup = setupOf(setupStock, setupCollection, setupRead);
    const item = chosen(setup, { b: 2 }, setup.m2.id, 2);
    const broken = {
      variantId: setup.variant.id,
      quantity: 1,
      selections: [{ optionId: setup.options.b, quantity: 2 }],
    };
    const stray = {
      ...item,
      quantity: 1,
      selections: [
        ...item.selections,
        { optionId: Bun.randomUUIDv7(), quantity: 1 },
      ],
    };
    const { data: quoted, error: quoteError } = await treaty(cartRouter)
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post({ items: [item, broken, stray] }, query);
    expect(quoteError).toBeNull();
    expect(quoted).toMatchObject({
      lines: [
        {
          quantity: 2,
          unitPrice: 1500 + 300 + 50,
          issue: null,
          productSlug: expect.any(String),
          contents: [
            { quantity: 2, chosen: true },
            { quantity: 1, chosen: true },
            { name: setup.box.name, quantity: 1, chosen: false },
          ],
        },
        { quantity: 1, issue: "CHOICE_INCOMPLETE" },
        { quantity: 1, issue: "CHOICE_INCOMPLETE" },
      ],
    });
    await expectNoDrift(testDb);
  });

  test("quotes a line whose chosen option is left alone in its slot", async () => {
    const setupStock = await packStock();
    const { data: setupCollection, error: setupCollectionError } =
      await collections.collections.post(
        collectionBody([setupStock.m1.productId, setupStock.m2.productId]),
      );
    expect(setupCollectionError).toBeNull();
    expectDefined(setupCollection);
    const { data: setupPosted, error: setupPostError } =
      await admin.products.post(packBody(setupStock, setupCollection.id));
    expect(setupPostError).toBeNull();
    expectDefined(setupPosted);
    const { data: setupRead, error: setupReadError } = await admin
      .products({ id: setupPosted.id })
      .get(query);
    expect(setupReadError).toBeNull();
    expectDefined(setupRead);
    const setup = setupOf(setupStock, setupCollection, setupRead);
    const item = chosen(setup, { a: 2 }, setup.m1.id, 2);
    const { error: deletedOption } = await admin
      .products({ id: setup.pack.id })
      .patch(
        {
          variants: {
            update: [
              {
                id: setup.variant.id,
                slots: sentSlots(setup.variant).map((slot) =>
                  slot.id === setup.slots.first.id
                    ? { ...slot, options: [{ variantId: setup.a.id }] }
                    : slot,
                ),
              },
            ],
          },
        },
        { headers: { "x-version": setup.pack.version } },
      );
    expect(deletedOption).toBeNull();

    const { data: quoted, error: quoteError } = await treaty(cartRouter)
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post({ items: [item] }, query);
    expect(quoteError).toBeNull();
    expect(quoted?.lines).toMatchObject([{ quantity: 2, issue: null }]);
    await expectNoDrift(testDb);
  });

  test("flags a line whose choices the shop removes as incomplete, and refuses its checkout", async () => {
    const setupStock = await packStock();
    const { data: setupCollection, error: setupCollectionError } =
      await collections.collections.post(
        collectionBody([setupStock.m1.productId, setupStock.m2.productId]),
      );
    expect(setupCollectionError).toBeNull();
    expectDefined(setupCollection);
    const { data: setupPosted, error: setupPostError } =
      await admin.products.post(packBody(setupStock, setupCollection.id));
    expect(setupPostError).toBeNull();
    expectDefined(setupPosted);
    const { data: setupRead, error: setupReadError } = await admin
      .products({ id: setupPosted.id })
      .get(query);
    expect(setupReadError).toBeNull();
    expectDefined(setupRead);
    const setup = setupOf(setupStock, setupCollection, setupRead);
    const api = await shopper();
    const items = [
      chosen(setup, { a: 2 }, setup.m1.id),
      chosen(setup, { a: 2 }, setup.m2.id, 3),
    ];
    const quote = () =>
      api
        .stores({ storeId: spiceWorldStoreId })
        .cart.quote.post({ items }, query);
    const { data: collection, error: collectionError } = await collections
      .collections({ id: setup.collection.id })
      .get();
    expect(collectionError).toBeNull();
    expectDefined(collection);
    const { error: reordered } = await collections
      .collections({ id: collection.id })
      .patch(
        { productIds: [setup.m2.productId, setup.m1.productId] },
        { headers: { "x-version": collection.version } },
      );
    expect(reordered).toBeNull();
    const { data: reread, error: rereadError } = await collections
      .collections({ id: collection.id })
      .get();
    expect(rereadError).toBeNull();
    expect(reread?.productIds).toEqual([
      setup.m2.productId,
      setup.m1.productId,
    ]);
    const kept = await quote();
    expect(kept.data?.lines).toMatchObject([{ issue: null }, { issue: null }]);

    const { error: removed } = await collections
      .collections({ id: collection.id })
      .patch(
        { products: { remove: [setup.m1.productId] } },
        { headers: { "x-version": collection.version + 1 } },
      );
    expect(removed).toBeNull();
    const incomplete = await quote();
    expect(incomplete.data?.lines).toMatchObject([
      { quantity: 1, issue: "CHOICE_INCOMPLETE" },
      { quantity: 3, issue: null },
    ]);
    expect(incomplete.data?.lines[0]?.selections).toHaveLength(1);
    expect(incomplete.data?.lines.map((line) => line.item)).toEqual(items);
    expect(incomplete.data?.blockedBy).toContain("no longer fill its slots");

    const refused = await api
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post(
        { ...shopPages, termsId, delivery, items },
        { query: { locale: LOCALE } },
      );
    expect(refused.error).toMatchObject({
      status: 409,
      value: { code: "CHOICE_INCOMPLETE", ids: [setup.variant.id] },
    });
    await expectNoDrift(testDb);
  });

  test("leaves the packs offering a collection alone when a member changes nothing they read", async () => {
    const setupStock = await packStock();
    const { data: setupCollection, error: setupCollectionError } =
      await collections.collections.post(
        collectionBody([setupStock.m1.productId, setupStock.m2.productId]),
      );
    expect(setupCollectionError).toBeNull();
    expectDefined(setupCollection);
    const { data: setupPosted, error: setupPostError } =
      await admin.products.post(packBody(setupStock, setupCollection.id));
    expect(setupPostError).toBeNull();
    expectDefined(setupPosted);
    const { data: setupRead, error: setupReadError } = await admin
      .products({ id: setupPosted.id })
      .get(query);
    expect(setupReadError).toBeNull();
    expectDefined(setupRead);
    const setup = setupOf(setupStock, setupCollection, setupRead);
    const member = setup.m1.productId;
    const { data: describedMember, error: describedMemberError } = await admin
      .products({ id: member })
      .get(query);
    expect(describedMemberError).toBeNull();
    expectDefined(describedMember);
    const described = await recordPurges(async () =>
      admin.products({ id: member }).patch(
        {
          translations: {
            update: [{ locale: LOCALE, description: "fresh" }],
          },
        },
        { headers: { "x-version": describedMember.version } },
      ),
    );
    expect(described.result.error).toBeNull();
    expect(described.stale).not.toContain(`product:${setup.pack.id}`);
    const { data: draftedMember, error: draftedMemberError } = await admin
      .products({ id: member })
      .get(query);
    expect(draftedMemberError).toBeNull();
    expectDefined(draftedMember);
    const drafted = await recordPurges(async () =>
      admin
        .products({ id: member })
        .patch(
          { status: "DRAFT" },
          { headers: { "x-version": draftedMember.version } },
        ),
    );
    expect(drafted.result.error).toBeNull();
    expect(drafted.stale).toContain(`product:${setup.pack.id}`);
    await expectNoDrift(testDb);
  });

  test("checks out a pack with choices, reserving what was chosen", async () => {
    const setupStock = await packStock();
    const { data: setupCollection, error: setupCollectionError } =
      await collections.collections.post(
        collectionBody([setupStock.m1.productId, setupStock.m2.productId]),
      );
    expect(setupCollectionError).toBeNull();
    expectDefined(setupCollection);
    const { data: setupPosted, error: setupPostError } =
      await admin.products.post(packBody(setupStock, setupCollection.id));
    expect(setupPostError).toBeNull();
    expectDefined(setupPosted);
    const { data: setupRead, error: setupReadError } = await admin
      .products({ id: setupPosted.id })
      .get(query);
    expect(setupReadError).toBeNull();
    expectDefined(setupRead);
    const setup = setupOf(setupStock, setupCollection, setupRead);
    const api = await shopper();
    const { data, error } = await api
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post(
        {
          ...shopPages,
          termsId,
          delivery,
          items: [chosen(setup, { a: 1, b: 1 }, setup.m1.id, 2)],
        },
        { query: { locale: LOCALE } },
      );
    expect(error).toBeNull();
    expectDefined(data);
    expect(data.order).toMatchObject({
      subtotalAmount: 3400,
      items: [
        {
          variantId: setup.variant.id,
          unitPrice: 1700,
          quantity: 2,
          totalPrice: 3400,
          children: [
            { variantId: setup.a.id, quantity: 2, allocatedAmount: 857 },
            { variantId: setup.b.id, quantity: 2, allocatedAmount: 1800 },
            { variantId: setup.m1.id, quantity: 2, allocatedAmount: 743 },
            { variantId: null, quantity: 2, allocatedAmount: 0 },
          ],
        },
      ],
    });
    expect(
      await Promise.all(
        [setup.a, setup.b, setup.m1, setup.m2].map(({ inventoryId }) =>
          reservedOf(inventoryId),
        ),
      ),
    ).toEqual([2, 2, 2, 0]);
    expect(await reservedOf(setup.box.id)).toBe(2);
    await payOrder(data.order);
    await expectNoDrift(testDb);
  });

  test("reports a short fixed part of a pack with choices as insufficient stock", async () => {
    const setupStock = await packStock();
    const { data: setupCollection, error: setupCollectionError } =
      await collections.collections.post(
        collectionBody([setupStock.m1.productId, setupStock.m2.productId]),
      );
    expect(setupCollectionError).toBeNull();
    expectDefined(setupCollection);
    const { data: setupPosted, error: setupPostError } =
      await admin.products.post(packBody(setupStock, setupCollection.id));
    expect(setupPostError).toBeNull();
    expectDefined(setupPosted);
    const { data: setupRead, error: setupReadError } = await admin
      .products({ id: setupPosted.id })
      .get(query);
    expect(setupReadError).toBeNull();
    expectDefined(setupRead);
    const setup = setupOf(setupStock, setupCollection, setupRead);
    const api = await shopper();
    const items = [chosen(setup, { a: 2 }, setup.m1.id)];
    const { error: emptied } = await inventories
      .inventories({ id: setup.box.id })
      .patch({ count: 0 });
    expect(emptied).toBeNull();
    const { data } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post({ items }, query);
    expect(data?.lines).toMatchObject([{ issue: "INSUFFICIENT_STOCK" }]);
    const refused = await api
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post(
        { ...shopPages, termsId, delivery, items },
        { query: { locale: LOCALE } },
      );
    expect(refused.error).toMatchObject({
      status: 409,
      value: { code: "INSUFFICIENT_STOCK" },
    });
    await expectNoDrift(testDb);
  });

  test("refuses a choice no longer for sale or out of stock", async () => {
    const setupStock = await packStock();
    const { data: setupCollection, error: setupCollectionError } =
      await collections.collections.post(
        collectionBody([setupStock.m1.productId, setupStock.m2.productId]),
      );
    expect(setupCollectionError).toBeNull();
    expectDefined(setupCollection);
    const { data: setupPosted, error: setupPostError } =
      await admin.products.post(packBody(setupStock, setupCollection.id));
    expect(setupPostError).toBeNull();
    expectDefined(setupPosted);
    const { data: setupRead, error: setupReadError } = await admin
      .products({ id: setupPosted.id })
      .get(query);
    expect(setupReadError).toBeNull();
    expectDefined(setupRead);
    const setup = setupOf(setupStock, setupCollection, setupRead);
    const api = await shopper();
    const items = [
      chosen(setup, { a: 2 }, setup.m1.id),
      chosen(setup, { a: 2 }, setup.m2.id),
    ];
    const { data: owner, error: ownerError } = await admin
      .products({ id: setup.m1.productId })
      .get(query);
    expect(ownerError).toBeNull();
    expectDefined(owner);
    const { error: unpublished } = await admin
      .products({ id: setup.m1.productId })
      .patch({ status: "DRAFT" }, { headers: { "x-version": owner.version } });
    expect(unpublished).toBeNull();
    const { error: emptied } = await inventories
      .inventories({ id: setup.m2.inventoryId })
      .patch({ count: 0 });
    expect(emptied).toBeNull();
    const { data } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post({ items }, query);
    expect(data?.lines).toMatchObject([
      { issue: "CHOICE_UNAVAILABLE" },
      { issue: "CHOICE_UNAVAILABLE" },
    ]);
    const refused = await api
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post(
        { ...shopPages, termsId, delivery, items },
        { query: { locale: LOCALE } },
      );
    expect(refused.error).toMatchObject({
      status: 409,
      value: { code: "CHOICE_UNAVAILABLE" },
    });
    await expectNoDrift(testDb);
  });
});
