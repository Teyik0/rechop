import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@spice-world/server/client";
import { cartRouter } from "@spice-world/server/modules/carts";
import { collectionRouter } from "@spice-world/server/modules/collections";
import { inventoryRouter } from "@spice-world/server/modules/inventories";
import { productsRouter } from "@spice-world/server/modules/products";
import type * as ProductModel from "@spice-world/server/modules/products/model";
import { adminView } from "@spice-world/server/modules/products/model";
import { eq } from "drizzle-orm";

import { inventoryTable } from "../drizzle/schema";
import { testDb } from "./setup";
import {
  createSessionCookie,
  createTestStock,
  createTestVariant,
  expectDefined,
  expectNoDrift,
  file,
  insertVariant,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  randomLowerString,
  shippingAddress,
  shopOrigin,
  translated,
} from "./utils/helper";
import { recordPurges } from "./utils/vercel";

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const admin = treaty(productsRouter, { headers });
const collections = treaty(collectionRouter, { headers });
const inventories = treaty(inventoryRouter, { headers });
const cumin = `${import.meta.dir}/public/cumin.webp`;
const query = { query: { locale: LOCALE } };

const shopper = async () =>
  treaty(cartRouter, {
    headers: {
      cookie: await createSessionCookie(testDb, "user"),
      [PUBLIC_ORIGIN_HEADER]: shopOrigin,
    },
  });

const newCollection = async (productIds: string[]) => {
  const { data, error } = await collections.collections.post({
    handle: `picks-${randomLowerString(10)}`,
    translations: named("picks"),
    productIds,
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const readCollection = async (id: string) => {
  const { data } = await collections.collections({ id }).get();
  expectDefined(data);
  return data;
};

const readProduct = async (id: string) => {
  const { data } = await admin.products({ id }).get(query);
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

const versionOf = async (id: string) => (await readProduct(id)).version;

const reservedOf = async (inventoryId: string) => {
  const [stock] = await testDb.db
    .select({ reserved: inventoryTable.reserved })
    .from(inventoryTable)
    .where(eq(inventoryTable.id, inventoryId));
  return stock?.reserved;
};

const choicePack = async () => {
  const [a, b, m1, m2] = await Promise.all([
    createTestVariant(testDb, { price: 400, stock: 20 }),
    createTestVariant(testDb, { price: 700, stock: 20 }),
    createTestVariant(testDb, { price: 300, stock: 20 }),
    createTestVariant(testDb, { price: 350, stock: 20 }),
  ]);
  const box = await createTestStock(testDb, { onHand: 20 });
  const collection = await newCollection([m1.productId, m2.productId]);
  const slots: ProductModel.bundleVariantCreate["slots"] = [
    {
      quantity: 2,
      options: [{ variantId: a.id }, { variantId: b.id, priceDelta: 150 }],
    },
    {
      quantity: 1,
      options: [{ collectionId: collection.id, priceDelta: 50 }],
    },
    { quantity: 1, options: [{ inventoryId: box.id }] },
  ];
  const { data, error } = await admin.products.post({
    kind: "BUNDLE",
    translations: translated(`pack ${randomLowerString(8)}`),
    status: "PUBLISHED",
    images: [{ position: 0, file: file(cumin) }],
    variants: [{ price: 1500, names: named("choice box"), slots }],
  });
  expect(error).toBeNull();
  expectDefined(data);
  const pack = await readPack(data.id);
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
    pack,
    variant,
    collection,
    box,
    a,
    b,
    m1,
    m2,
    slots: { first, second, boxed },
    options: { a: optionOf(a.id), b: optionOf(b.id), picks: picks.id },
  };
};

type Setup = Awaited<ReturnType<typeof choicePack>>;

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

  test("adds the same choices to one line and other choices to another", async () => {
    const setup = await choicePack();
    const api = await shopper();
    const first = chosen(setup, { a: 1, b: 1 }, setup.m1.id);
    const { error } = await api.account.cart.patch(
      { items: { add: [first] } },
      query,
    );
    expect(error).toBeNull();
    const { data } = await api.account.cart.patch(
      {
        items: {
          add: [
            { ...first, selections: first.selections.toReversed() },
            chosen(setup, { a: 2 }, setup.m2.id),
          ],
        },
      },
      query,
    );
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
              priceDelta: 0,
            },
            expect.objectContaining({
              optionId: setup.options.b,
              quantity: 1,
              priceDelta: 150,
            }),
            expect.objectContaining({
              slotId: setup.slots.second.id,
              optionId: setup.options.picks,
              variantId: setup.m1.id,
              priceDelta: 50,
            }),
          ]),
        },
        { quantity: 1, unitPrice: 1550, issue: null },
      ],
      blockedBy: null,
    });
    await expectNoDrift(testDb);
  });

  test("lists every problem of the choices at once", async () => {
    const setup = await choicePack();
    const [single, draft] = await Promise.all([
      createTestVariant(testDb),
      createTestVariant(testDb, { status: "DRAFT" }),
    ]);
    const api = await shopper();
    const missing = Bun.randomUUIDv7();
    const { error } = await api.account.cart.patch(
      {
        items: {
          add: [
            {
              variantId: single.id,
              quantity: 1,
              selections: [{ optionId: setup.options.a, quantity: 1 }],
            },
            { variantId: setup.variant.id, quantity: 1 },
            {
              variantId: setup.variant.id,
              quantity: 1,
              selections: [
                { optionId: setup.options.a, quantity: 1 },
                { optionId: missing, quantity: 1 },
                {
                  optionId: setup.options.picks,
                  variantId: draft.id,
                  quantity: 1,
                },
              ],
            },
            {
              variantId: setup.variant.id,
              quantity: 1,
              selections: [
                { optionId: setup.options.a, quantity: 3 },
                { optionId: setup.options.picks, quantity: 1 },
              ],
            },
          ],
          remove: [missing],
        },
      },
      query,
    );
    expectDefined(error);
    expect(error.status).toBe(422);
    const { details } = error.value as unknown as {
      details: { problems: { code: string; ids: string[] }[] };
    };
    const { problems } = details;
    expect(problems).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          code: "CART_LINE_NOT_FOUND",
          ids: [missing],
        }),
        expect.objectContaining({
          code: "CHOICE_NOT_EXPECTED",
          ids: [single.id],
        }),
        expect.objectContaining({
          code: "CHOICE_REQUIRED",
          ids: [setup.variant.id],
        }),
        expect.objectContaining({
          code: "CHOICE_OPTION_NOT_FOUND",
          ids: [missing],
        }),
        expect.objectContaining({
          code: "CHOICE_VARIANT_NOT_ELIGIBLE",
          ids: [draft.id],
        }),
        expect.objectContaining({
          code: "CHOICE_QUANTITY_MISMATCH",
          ids: [setup.slots.first.id],
        }),
        expect.objectContaining({
          code: "CHOICE_VARIANT_MISSING",
          ids: [setup.options.picks],
        }),
      ]),
    );
    expect(problems).toHaveLength(8);
    const { data } = await api.account.cart.get(query);
    expect(data?.lines).toEqual([]);
  });

  test("quotes a guest cart with choices and merges it on sign-in, idempotently", async () => {
    const setup = await choicePack();
    const item = chosen(setup, { b: 2 }, setup.m2.id, 2);
    const broken = {
      variantId: setup.variant.id,
      quantity: 1,
      selections: [{ optionId: setup.options.b, quantity: 2 }],
    };
    const { data: quoted } = await treaty(cartRouter).cart.quote.post(
      { items: [item, broken] },
      query,
    );
    expect(quoted).toMatchObject({
      lines: [
        { id: null, quantity: 2, unitPrice: 1500 + 300 + 50, issue: null },
        { id: null, quantity: 1, issue: "CHOICE_INCOMPLETE" },
      ],
    });
    const api = await shopper();
    const first = await api.account.cart.merge.post(
      { items: [item, broken] },
      query,
    );
    const second = await api.account.cart.merge.post({ items: [item] }, query);
    expect(first.data?.skipped).toEqual([setup.variant.id]);
    expect(second.data?.skipped).toEqual([]);
    expect(second.data?.cart.lines).toMatchObject([
      { quantity: 2, unitPrice: 1850, issue: null },
    ]);
    expect(second.data?.cart.lines).toHaveLength(1);
    await expectNoDrift(testDb);
  });

  test("keeps a line whose choices the shop removes as incomplete, and merges the lines that become one", async () => {
    const setup = await choicePack();
    const api = await shopper();
    await api.account.cart.patch(
      {
        items: {
          add: [
            chosen(setup, { a: 2 }, setup.m1.id),
            chosen(setup, { a: 2 }, setup.m2.id, 3),
          ],
        },
      },
      query,
    );
    const collection = await readCollection(setup.collection.id);
    const { error: reordered } = await collections
      .collections({ id: collection.id })
      .patch(
        { productIds: [setup.m2.productId, setup.m1.productId] },
        { headers: { "x-version": collection.version } },
      );
    expect(reordered).toBeNull();
    expect((await readCollection(collection.id)).productIds).toEqual([
      setup.m2.productId,
      setup.m1.productId,
    ]);
    const kept = await api.account.cart.get(query);
    expect(kept.data?.lines).toMatchObject([{ issue: null }, { issue: null }]);

    const { error: removed } = await collections
      .collections({ id: collection.id })
      .patch(
        { products: { remove: [setup.m1.productId] } },
        { headers: { "x-version": collection.version + 1 } },
      );
    expect(removed).toBeNull();
    const incomplete = await api.account.cart.get(query);
    expect(incomplete.data?.lines).toMatchObject([
      { quantity: 1, issue: "CHOICE_INCOMPLETE" },
      { quantity: 3, issue: null },
    ]);
    expect(incomplete.data?.blockedBy).toContain("no longer fill its slots");

    const { error: gone } = await admin
      .products({ id: setup.m2.productId })
      .delete();
    expect(gone).toBeNull();
    const merged = await api.account.cart.get(query);
    expect(merged.data?.lines).toMatchObject([
      {
        quantity: 4,
        issue: "CHOICE_INCOMPLETE",
        selections: [{ quantity: 2 }],
      },
    ]);
    expect(merged.data?.lines).toHaveLength(1);
    const refused = await api.account.cart.checkout.post({
      shippingAddress,
      locale: LOCALE,
    });
    expect(refused.error).toMatchObject({
      status: 409,
      value: { code: "CHOICE_INCOMPLETE", ids: [setup.variant.id] },
    });
    await expectNoDrift(testDb);
  });

  test("drops the choices of a deleted option, slot or variant", async () => {
    const setup = await choicePack();
    const extra = await insertVariant(testDb.db, {
      productId: setup.m1.productId,
      price: 320,
      sku: crypto.randomUUID(),
    });
    const api = await shopper();
    await api.account.cart.patch(
      {
        items: {
          add: [
            chosen(setup, { a: 1, b: 1 }, setup.m1.id),
            chosen(setup, { b: 2 }, extra.id),
          ],
        },
      },
      query,
    );
    const { error: deletedVariant } = await admin
      .products({ id: setup.m1.productId })
      .patch(
        {
          variants: { delete: [extra.id] },
          inventories: { delete: [extra.inventoryId] },
        },
        { headers: { "x-version": await versionOf(setup.m1.productId) } },
      );
    expect(deletedVariant).toBeNull();
    const { data: afterVariant } = await api.account.cart.get(query);
    expect(afterVariant?.lines).toMatchObject([
      { issue: null },
      { issue: "CHOICE_INCOMPLETE" },
    ]);

    const pack = await readPack(setup.pack.id);
    const { error: deletedOption } = await admin
      .products({ id: pack.id })
      .patch(
        {
          variants: {
            update: [
              {
                id: setup.variant.id,
                slots: {
                  update: [
                    {
                      id: setup.slots.first.id,
                      options: { delete: [setup.options.b] },
                    },
                  ],
                  delete: [setup.slots.second.id],
                },
              },
            ],
          },
        },
        { headers: { "x-version": pack.version } },
      );
    expect(deletedOption).toBeNull();
    const { data } = await api.account.cart.get(query);
    expect(data?.lines).toMatchObject([
      {
        quantity: 1,
        issue: "CHOICE_INCOMPLETE",
        selections: [{ quantity: 1 }],
      },
      { quantity: 1, issue: null, selections: [], unitPrice: 1500 },
    ]);
    await expectNoDrift(testDb);
  });

  test("deletes a pack variant or a whole pack that carts hold with choices", async () => {
    const [kept, deleted] = await Promise.all([choicePack(), choicePack()]);
    const api = await shopper();
    const { error: added } = await api.account.cart.patch(
      {
        items: {
          add: [
            chosen(kept, { a: 2 }, kept.m1.id),
            chosen(deleted, { b: 2 }, deleted.m2.id),
          ],
        },
      },
      query,
    );
    expect(added).toBeNull();
    const { error: replaced } = await admin
      .products({ id: kept.pack.id })
      .patch(
        {
          variants: {
            create: [
              {
                price: 900,
                names: named("box only"),
                slots: [
                  { quantity: 1, options: [{ inventoryId: kept.box.id }] },
                ],
              },
            ],
            delete: [kept.variant.id],
          },
        },
        { headers: { "x-version": kept.pack.version } },
      );
    expect(replaced).toBeNull();
    const { error: gone } = await admin
      .products({ id: deleted.pack.id })
      .delete();
    expect(gone).toBeNull();
    const { data } = await api.account.cart.get(query);
    expect(data?.lines).toEqual([]);
    await expectNoDrift(testDb);
  });

  test("drops the choices of a product leaving the collection through its own PATCH or a bulk PATCH", async () => {
    const setup = await choicePack();
    const api = await shopper();
    await api.account.cart.patch(
      {
        items: {
          add: [
            chosen(setup, { a: 2 }, setup.m1.id),
            chosen(setup, { b: 2 }, setup.m2.id),
          ],
        },
      },
      query,
    );
    const { error: single } = await admin
      .products({ id: setup.m1.productId })
      .patch(
        { collections: { remove: [setup.collection.id] } },
        { headers: { "x-version": await versionOf(setup.m1.productId) } },
      );
    expect(single).toBeNull();
    const { data: afterSingle } = await api.account.cart.get(query);
    expect(afterSingle?.lines).toMatchObject([
      {
        issue: "CHOICE_INCOMPLETE",
        selections: [{ optionId: setup.options.a }],
      },
      { issue: null },
    ]);
    const { error: bulk } = await admin.products.bulk.patch({
      products: [
        {
          id: setup.m2.productId,
          version: await versionOf(setup.m2.productId),
          collections: { remove: [setup.collection.id] },
        },
      ],
    });
    expect(bulk).toBeNull();
    const { data } = await api.account.cart.get(query);
    expect(data?.lines).toMatchObject([
      {
        issue: "CHOICE_INCOMPLETE",
        selections: [{ optionId: setup.options.a }],
      },
      {
        issue: "CHOICE_INCOMPLETE",
        selections: [{ optionId: setup.options.b }],
      },
    ]);
    await expectNoDrift(testDb);
  });

  test("leaves the packs offering a collection alone when a member changes nothing they read", async () => {
    const setup = await choicePack();
    const member = setup.m1.productId;
    const described = await recordPurges(async () =>
      admin.products({ id: member }).patch(
        {
          translations: {
            update: [{ locale: LOCALE, description: "fresh" }],
          },
        },
        { headers: { "x-version": await versionOf(member) } },
      ),
    );
    expect(described.result.error).toBeNull();
    expect(described.stale).not.toContain(`product:${setup.pack.id}`);
    const drafted = await recordPurges(async () =>
      admin
        .products({ id: member })
        .patch(
          { status: "DRAFT" },
          { headers: { "x-version": await versionOf(member) } },
        ),
    );
    expect(drafted.result.error).toBeNull();
    expect(drafted.stale).toContain(`product:${setup.pack.id}`);
    await expectNoDrift(testDb);
  });

  test("checks out a pack with choices, reserving what was chosen", async () => {
    const setup = await choicePack();
    const api = await shopper();
    await api.account.cart.patch(
      { items: { add: [chosen(setup, { a: 1, b: 1 }, setup.m1.id, 2)] } },
      query,
    );
    const { data, error } = await api.account.cart.checkout.post({
      shippingAddress,
      locale: LOCALE,
    });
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

    const { orderService } =
      await import("@spice-world/server/modules/orders/service");
    await orderService.handleOrderPaid(
      data.order.stripeSessionId,
      data.order.id,
      `pi_${data.order.id}`,
      data.order.totalAmount,
    );
    const { data: after } = await api.account.cart.get(query);
    expect(after?.lines).toEqual([]);
    await expectNoDrift(testDb);
  });

  test("adds a pick while the shop removes it from the collection, without a deadlock", async () => {
    const setup = await choicePack();
    const api = await shopper();
    const rounds = Array.from({ length: 12 }, () =>
      createTestVariant(testDb, { price: 300, stock: 20 }),
    );
    const members = await Promise.all(rounds);
    const added = await collections
      .collections({ id: setup.collection.id })
      .patch(
        { products: { add: members.map(({ productId }) => productId) } },
        { headers: { "x-version": setup.collection.version } },
      );
    expect(added.error).toBeNull();
    let version = setup.collection.version + 1;
    for (const member of members) {
      // biome-ignore lint/performance/noAwaitInLoops: Each round races one add against one removal.
      const [cart, removal] = await Promise.all([
        api.account.cart.patch(
          { items: { add: [chosen(setup, { a: 2 }, member.id)] } },
          query,
        ),
        collections
          .collections({ id: setup.collection.id })
          .patch(
            { products: { remove: [member.productId] } },
            { headers: { "x-version": version } },
          ),
      ]);
      version += 1;
      expect(removal.error).toBeNull();
      expect([null, 422]).toContain(cart.error?.status ?? null);
    }
    const { data } = await api.account.cart.get(query);
    expect(
      data?.lines.every(({ issue }) => issue === "CHOICE_INCOMPLETE"),
    ).toBe(true);
    await expectNoDrift(testDb);
  });

  test("reports a short fixed part of a pack with choices as insufficient stock", async () => {
    const setup = await choicePack();
    const api = await shopper();
    await api.account.cart.patch(
      { items: { add: [chosen(setup, { a: 2 }, setup.m1.id)] } },
      query,
    );
    const { error: emptied } = await inventories
      .inventories({ id: setup.box.id })
      .patch({ count: 0 });
    expect(emptied).toBeNull();
    const { data } = await api.account.cart.get(query);
    expect(data?.lines).toMatchObject([{ issue: "INSUFFICIENT_STOCK" }]);
    const refused = await api.account.cart.checkout.post({
      shippingAddress,
      locale: LOCALE,
    });
    expect(refused.error).toMatchObject({
      status: 409,
      value: { code: "INSUFFICIENT_STOCK" },
    });
    await expectNoDrift(testDb);
  });

  test("refuses a choice no longer for sale or out of stock", async () => {
    const setup = await choicePack();
    const api = await shopper();
    await api.account.cart.patch(
      {
        items: {
          add: [
            chosen(setup, { a: 2 }, setup.m1.id),
            chosen(setup, { a: 2 }, setup.m2.id),
          ],
        },
      },
      query,
    );
    const { error: unpublished } = await admin
      .products({ id: setup.m1.productId })
      .patch(
        { status: "DRAFT" },
        { headers: { "x-version": await versionOf(setup.m1.productId) } },
      );
    expect(unpublished).toBeNull();
    const { error: emptied } = await inventories
      .inventories({ id: setup.m2.inventoryId })
      .patch({ count: 0 });
    expect(emptied).toBeNull();
    const { data } = await api.account.cart.get(query);
    expect(data?.lines).toMatchObject([
      { issue: "CHOICE_UNAVAILABLE" },
      { issue: "CHOICE_UNAVAILABLE" },
    ]);
    const refused = await api.account.cart.checkout.post({
      shippingAddress,
      locale: LOCALE,
    });
    expect(refused.error).toMatchObject({
      status: 409,
      value: { code: "CHOICE_UNAVAILABLE" },
    });
    await expectNoDrift(testDb);
  });
});
