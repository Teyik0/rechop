import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { cartRouter } from "@rechop/server/modules/carts";
import { discountRouter } from "@rechop/server/modules/discounts";
import type * as DiscountModel from "@rechop/server/modules/discounts/model";
import { orderService } from "@rechop/server/modules/orders/service";
import { productsRouter } from "@rechop/server/modules/products";
import { eq, sql } from "drizzle-orm";

import { orderTable, productTable } from "../../drizzle/schema";
import { priced, spiceWorldStoreId, testDb } from "../setup";
import { DOUBTFUL_STREET } from "../utils/address-validation";
import {
  createSessionCookie,
  createSharedVariants,
  createTestProducts,
  createTestVariant,
  expectDefined,
  insertVariant,
  LOCALE,
  mockStripe,
  named,
  randomLowerString,
  sessionOf,
  shippingAddress,
  shopOrigin,
} from "../utils/helper";
import { serveDomains } from "../utils/stores";

const adminHeaders = { cookie: await createSessionCookie(testDb) };
const admin = treaty(discountRouter, { headers: adminHeaders });
const catalog = treaty(productsRouter, { headers: adminHeaders });

const shopper = async () =>
  treaty(cartRouter, {
    headers: {
      cookie: await createSessionCookie(testDb, "customer"),
      [PUBLIC_ORIGIN_HEADER]: shopOrigin,
    },
  });

const versionOf = async (productId: string) => {
  const [product] = await testDb.db
    .select({ version: productTable.version })
    .from(productTable)
    .where(eq(productTable.id, productId));
  expectDefined(product);
  return product.version;
};

const createDiscount = async (
  rule: Omit<DiscountModel.postBody, "translations" | "codes">,
) => {
  const { data, error } = await admin.discounts.post({
    translations: named("cart discount"),
    codes: { code: `C${randomLowerString(12).toUpperCase()}` },
    ...rule,
  });
  expect(error).toBeNull();
  expectDefined(data);
  const [first] = data.codes;
  expectDefined(first);
  return first.code;
};

describe.concurrent("cart", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  test("sets a line idempotently and prices it", async () => {
    const api = await shopper();
    const variant = await createTestVariant(testDb, { price: 1200 });
    const { data: added } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        {
          items: { add: [{ variantId: variant.id, quantity: 1 }] },
        },
        { query: { locale: LOCALE } },
      );
    const id = added?.lines[0]?.id;
    expectDefined(id);
    await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { set: [{ id, quantity: 2 }] } },
        { query: { locale: LOCALE } },
      );
    const { data, error } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { set: [{ id, quantity: 2 }] } },
        { query: { locale: LOCALE } },
      );
    expect(error).toBeNull();
    expect(data).toMatchObject({
      lines: [
        {
          id,
          variantId: variant.id,
          selections: [],
          quantity: 2,
          unitPrice: 1200,
          totalPrice: 2400,
          issue: null,
          addedBy: null,
        },
      ],
      subtotalAmount: 2400,
      shippingAmount: 500,
      totalAmount: 2900,
      discount: null,
      blockedBy: null,
    });
  });

  test("applies a patch all or nothing", async () => {
    const api = await shopper();
    const [cumin, paprika, scarce] = await Promise.all([
      createTestVariant(testDb, { price: 1000 }),
      createTestVariant(testDb, { price: 500 }),
      createTestVariant(testDb, { stock: 1 }),
    ]);
    const { data: held } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        {
          items: {
            add: [
              { variantId: cumin.id, quantity: 1 },
              { variantId: paprika.id, quantity: 2 },
            ],
          },
        },
        { query: { locale: LOCALE } },
      );
    const [cuminLine, paprikaLine] = held?.lines ?? [];
    expectDefined(cuminLine?.id);
    expectDefined(paprikaLine?.id);
    const refused = await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: {
          add: [{ variantId: scarce.id, quantity: 2 }],
          set: [{ id: cuminLine.id, quantity: 4 }],
          remove: [paprikaLine.id],
        },
      },
      { query: { locale: LOCALE } },
    );
    expect(refused.error).toMatchObject({
      status: 409,
      value: {
        code: "INSUFFICIENT_STOCK",
        detail: `Insufficient stock for variant ${scarce.id}`,
        available: 1,
      },
    });
    const unchanged = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({ query: { locale: LOCALE } });
    expect(
      unchanged.data?.lines.map(({ variantId, quantity }) => ({
        variantId,
        quantity,
      })),
    ).toEqual([
      { variantId: cumin.id, quantity: 1 },
      { variantId: paprika.id, quantity: 2 },
    ]);
    const { data } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        {
          items: {
            set: [{ id: cuminLine.id, quantity: 4 }],
            remove: [paprikaLine.id],
          },
        },
        { query: { locale: LOCALE } },
      );
    expect(
      data?.lines.map(({ id, variantId, quantity }) => ({
        id,
        variantId,
        quantity,
      })),
    ).toEqual([{ id: cuminLine.id, variantId: cumin.id, quantity: 4 }]);
  });

  test("changes nothing for an empty patch or empty operations", async () => {
    const api = await shopper();
    const variant = await createTestVariant(testDb);
    const { data: filled, error: fillError } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { add: [{ variantId: variant.id, quantity: 2 }] } },
        { query: { locale: LOCALE } },
      );
    expect(fillError).toBeNull();
    expectDefined(filled);
    for (const body of [
      {},
      { items: {} },
      { items: { add: [], set: [], remove: [] } },
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: each patch reads the cart the previous one left
      const { data, error } = await api
        .stores({ storeId: spiceWorldStoreId })
        .cart.patch(body, {
          query: { locale: LOCALE },
        });
      expect(error).toBeNull();
      expect(data?.lines).toEqual(filled.lines);
    }
  });

  test("refuses a line named twice and unknown lines in one patch", async () => {
    const api = await shopper();
    const variant = await createTestVariant(testDb);
    const { data } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { add: [{ variantId: variant.id, quantity: 1 }] } },
        { query: { locale: LOCALE } },
      );
    const id = data?.lines[0]?.id;
    expectDefined(id);
    const twice = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { set: [{ id, quantity: 2 }], remove: [id] } },
        { query: { locale: LOCALE } },
      );
    expect(twice.error).toMatchObject({ status: 422 });
    const unknown = Bun.randomUUIDv7();
    const missing = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { set: [{ id: unknown, quantity: 2 }], remove: [id] } },
        { query: { locale: LOCALE } },
      );
    expect(missing.error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            { code: "CART_LINE_NOT_FOUND", field: "items", ids: [unknown] },
          ],
        },
      },
    });
  });

  test("reports an empty cart as blocked", async () => {
    const api = await shopper();
    const { data } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({ query: { locale: LOCALE } });
    expect(data).toMatchObject({
      lines: [],
      totalAmount: 500,
      blockedBy: "The cart is empty",
    });
  });

  test("refuses a variant that is not for sale or short of stock", async () => {
    const api = await shopper();
    const [draft, scarce] = await Promise.all([
      createTestVariant(testDb, { status: "DRAFT" }),
      createTestVariant(testDb, { stock: 3 }),
    ]);
    const unpublished = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        {
          items: { add: [{ variantId: draft.id, quantity: 1 }] },
        },
        { query: { locale: LOCALE } },
      );
    expect(unpublished.error).toMatchObject({
      status: 409,
      value: { code: "VARIANT_NOT_AVAILABLE" },
    });
    const [ghost, noLine] = [Bun.randomUUIDv7(), Bun.randomUUIDv7()];
    const missing = await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: {
          add: [{ variantId: ghost, quantity: 1 }],
          remove: [noLine],
        },
      },
      { query: { locale: LOCALE } },
    );
    expect(missing.error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            { code: "CART_LINE_NOT_FOUND", ids: [noLine] },
            { code: "VARIANT_NOT_FOUND", field: "items.add", ids: [ghost] },
          ],
        },
      },
    });
    const short = await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: { add: [{ variantId: scarce.id, quantity: 4 }] },
      },
      { query: { locale: LOCALE } },
    );
    expect(short.error).toMatchObject({
      value: { code: "INSUFFICIENT_STOCK", available: 3 },
    });
    const { data } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({ query: { locale: LOCALE } });
    expect(data?.lines).toEqual([]);
  });

  test("follows product changes without a copy to refresh", async () => {
    const api = await shopper();
    const variant = await createTestVariant(testDb, { price: 1000 });
    await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: { add: [{ variantId: variant.id, quantity: 1 }] },
      },
      { query: { locale: LOCALE } },
    );

    const repriced = await catalog.products({ id: variant.productId }).patch(
      {
        variants: {
          update: [{ id: variant.id, prices: { update: priced(1500) } }],
        },
      },
      { headers: { "x-version": await versionOf(variant.productId) } },
    );
    expect(repriced.error).toBeNull();
    const afterPrice = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({
        query: { locale: LOCALE },
      });
    expect(afterPrice.data).toMatchObject({
      lines: [{ unitPrice: 1500, totalPrice: 1500, issue: null }],
      subtotalAmount: 1500,
    });

    const archived = await catalog
      .products({ id: variant.productId })
      .patch(
        { status: "ARCHIVED" },
        { headers: { "x-version": await versionOf(variant.productId) } },
      );
    expect(archived.error).toBeNull();
    const afterArchive = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({
        query: { locale: LOCALE },
      });
    expect(afterArchive.data).toMatchObject({
      lines: [{ variantId: variant.id, issue: "UNAVAILABLE" }],
      subtotalAmount: 0,
      blockedBy: `Variant ${variant.id} is not available for purchase`,
    });

    const deleted = await catalog.products({ id: variant.productId }).delete();
    expect(deleted.error).toBeNull();
    const afterDelete = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({
        query: { locale: LOCALE },
      });
    expect(afterDelete.data?.lines).toEqual([]);
  });

  test("flags a line whose stock dropped after it was added", async () => {
    const api = await shopper();
    const variant = await createTestVariant(testDb, { stock: 5 });
    await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: { add: [{ variantId: variant.id, quantity: 5 }] },
      },
      { query: { locale: LOCALE } },
    );
    const other = await shopper();
    await other.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: { add: [{ variantId: variant.id, quantity: 2 }] },
      },
      { query: { locale: LOCALE } },
    );
    const { data: placed } = await other
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post({ shippingAddress }, { query: { locale: LOCALE } });
    expectDefined(placed);
    const { data } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({ query: { locale: LOCALE } });
    expect(data).toMatchObject({
      lines: [{ issue: "INSUFFICIENT_STOCK", available: 3 }],
      blockedBy: `Insufficient stock for variant ${variant.id}`,
    });
  });

  test("tells a kept item code needs an eligible item", async () => {
    const api = await shopper();
    const [target, other] = await Promise.all([
      createTestVariant(testDb),
      createTestVariant(testDb),
    ]);
    const code = await createDiscount({
      kind: "PERCENT",
      percent: 10,
      appliesTo: "ITEMS",
      targets: [{ variantId: target.id }],
    });
    await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: { add: [{ variantId: other.id, quantity: 1 }] },
      },
      { query: { locale: LOCALE } },
    );
    const { data } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch({ discountCode: code }, { query: { locale: LOCALE } });
    expect(data).toMatchObject({
      discount: {
        code,
        problem: "No item of the cart is eligible for this code",
        missing: 0,
      },
      discountAmount: 0,
    });
  });

  test("keeps a code that does not fit yet and applies it once it does", async () => {
    const api = await shopper();
    const variant = await createTestVariant(testDb, { price: 1000 });
    const code = await createDiscount({
      kind: "PERCENT",
      amounts: [{ currency: "EUR", minSubtotal: 3000 }],
      percent: 10,
      appliesTo: "ORDER",
    });
    await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: { add: [{ variantId: variant.id, quantity: 1 }] },
      },
      { query: { locale: LOCALE } },
    );
    const unknown = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch({ discountCode: "NOPE-404" }, { query: { locale: LOCALE } });
    expect(unknown.error).toMatchObject({
      status: 404,
      value: { code: "DISCOUNT_CODE_NOT_FOUND" },
    });
    const kept = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch({ discountCode: code }, { query: { locale: LOCALE } });
    expect(kept.data).toMatchObject({
      discount: {
        code,
        problem: "This code needs 3000 cents of eligible items",
        missing: 2000,
      },
      discountAmount: 0,
      blockedBy: "This code needs 3000 cents of eligible items",
    });
    const { data } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        {
          items: { add: [{ variantId: variant.id, quantity: 2 }] },
        },
        { query: { locale: LOCALE } },
      );
    expect(data).toMatchObject({
      discount: { code, problem: null, missing: null },
      lines: [{ discountAmount: 300 }],
      subtotalAmount: 3000,
      discountAmount: 300,
      totalAmount: 3200,
      blockedBy: null,
    });
    const removed = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch({ discountCode: null }, { query: { locale: LOCALE } });
    expect(removed.data).toMatchObject({ discount: null, discountAmount: 0 });
  });

  test("merges a guest cart with the max of each quantity, idempotently", async () => {
    const api = await shopper();
    const [cumin, paprika, draft] = await Promise.all([
      createTestVariant(testDb),
      createTestVariant(testDb),
      createTestVariant(testDb, { status: "DRAFT" }),
    ]);
    await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: { add: [{ variantId: cumin.id, quantity: 2 }] },
      },
      { query: { locale: LOCALE } },
    );
    const guest = [
      { variantId: cumin.id, quantity: 1 },
      { variantId: paprika.id, quantity: 3 },
      { variantId: draft.id, quantity: 1 },
    ];
    const first = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.merge.post({ items: guest }, { query: { locale: LOCALE } });
    const second = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.merge.post({ items: guest }, { query: { locale: LOCALE } });
    expect(first.data?.skipped).toEqual([draft.id]);
    expect(second.data).toEqual(first.data);
    expect(
      second.data?.cart.lines.map(({ variantId, quantity }) => ({
        variantId,
        quantity,
      })),
    ).toEqual([
      { variantId: cumin.id, quantity: 2 },
      { variantId: paprika.id, quantity: 3 },
    ]);
  });

  test("quotes a guest cart like the account cart, without unpublished products", async () => {
    const api = await shopper();
    const variant = await createTestVariant(testDb, { price: 1200 });
    const short = await createTestVariant(testDb, { stock: 1 });
    const unpublished = await createTestVariant(testDb, { status: "DRAFT" });
    const items = [
      { variantId: variant.id, quantity: 3 },
      { variantId: short.id, quantity: 1 },
    ];
    const { data: account } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        {
          items: { add: items },
        },
        { query: { locale: LOCALE } },
      );
    const guest = treaty(cartRouter);
    const { data: quoted, error } = await guest
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post({ items }, { query: { locale: LOCALE } });
    expect(error).toBeNull();
    expectDefined(account);
    expect(quoted).toEqual({
      ...account,
      lines: account.lines.map((line) => ({ ...line, id: null })),
    });
    const { data: blocked } = await guest
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post(
        {
          items: [
            { variantId: short.id, quantity: 2 },
            { variantId: unpublished.id, quantity: 1 },
          ],
        },
        { query: { locale: LOCALE } },
      );
    expect(blocked).toMatchObject({
      lines: [
        {
          variantId: short.id,
          issue: "INSUFFICIENT_STOCK",
          available: 1,
          addedBy: null,
        },
      ],
      discount: null,
    });
    expect(blocked?.lines).toHaveLength(1);
    expect(blocked?.blockedBy).not.toBeNull();
  });

  test("tells how many units a shared stock still allows", async () => {
    const [large, small] = await createSharedVariants(testDb, {
      quantity: 1000,
      usages: [250, 100],
    });
    expectDefined(large);
    expectDefined(small);
    const { data } = await treaty(cartRouter)
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post(
        {
          items: [
            { variantId: large.id, quantity: 2 },
            { variantId: small.id, quantity: 6 },
          ],
        },
        { query: { locale: LOCALE } },
      );
    expect(data?.lines).toMatchObject([
      { variantId: large.id, issue: null, available: null },
      { variantId: small.id, issue: "INSUFFICIENT_STOCK", available: 5 },
    ]);
  });

  test("offers what a shared stock leaves after the other lines", async () => {
    const [first, second] = await createSharedVariants(testDb, {
      quantity: 500,
      usages: [100, 100],
    });
    expectDefined(first);
    expectDefined(second);
    const { data } = await treaty(cartRouter)
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post(
        {
          items: [
            { variantId: first.id, quantity: 6 },
            { variantId: second.id, quantity: 3 },
          ],
        },
        { query: { locale: LOCALE } },
      );
    expect(data?.lines).toMatchObject([
      { variantId: first.id, issue: "INSUFFICIENT_STOCK", available: 2 },
      { variantId: second.id, issue: null, available: null },
    ]);
  });

  test("refuses a raise that would take the stock of a later line", async () => {
    const api = await shopper();
    const [first, second] = await createSharedVariants(testDb, {
      quantity: 500,
      usages: [100, 100],
    });
    expectDefined(first);
    expectDefined(second);
    const { cart } = api.stores({ storeId: spiceWorldStoreId });
    const add = (variantId: string, quantity: number) =>
      cart.patch(
        { items: { add: [{ variantId, quantity }] } },
        { query: { locale: LOCALE } },
      );
    const { data: held } = await add(first.id, 1);
    const firstLine = held?.lines[0]?.id;
    expectDefined(firstLine);
    expect((await add(second.id, 3)).error).toBeNull();
    const short = {
      status: 409,
      value: {
        code: "INSUFFICIENT_STOCK",
        detail: `Insufficient stock for variant ${first.id}`,
        available: 2,
      },
    };
    expect((await add(first.id, 2)).error).toMatchObject(short);
    const raised = await cart.patch(
      { items: { set: [{ id: firstLine, quantity: 3 }] } },
      { query: { locale: LOCALE } },
    );
    expect(raised.error).toMatchObject(short);
    const { data: unchanged } = await cart.get({ query: { locale: LOCALE } });
    expect(unchanged).toMatchObject({
      lines: [
        { variantId: first.id, quantity: 1, issue: null },
        { variantId: second.id, quantity: 3, issue: null },
      ],
      blockedBy: null,
    });
    const { data, error } = await add(first.id, 1);
    expect(error).toBeNull();
    expect(data).toMatchObject({
      lines: [
        { variantId: first.id, quantity: 2, issue: null },
        { variantId: second.id, quantity: 3, issue: null },
      ],
      blockedBy: null,
    });
  });

  test("lets a cart whose line runs short through other orders change its other lines", async () => {
    const api = await shopper();
    const [scarce, cumin] = await Promise.all([
      createTestVariant(testDb, { stock: 5 }),
      createTestVariant(testDb),
    ]);
    const { cart } = api.stores({ storeId: spiceWorldStoreId });
    const query = { query: { locale: LOCALE } };
    const { data: held } = await cart.patch(
      { items: { add: [{ variantId: scarce.id, quantity: 5 }] } },
      query,
    );
    const scarceLine = held?.lines[0]?.id;
    expectDefined(scarceLine);
    const other = (await shopper()).stores({ storeId: spiceWorldStoreId });
    await other.cart.patch(
      { items: { add: [{ variantId: scarce.id, quantity: 2 }] } },
      query,
    );
    const { data: placed } = await other.checkout.post(
      { shippingAddress },
      query,
    );
    expectDefined(placed);
    const { data: added, error } = await cart.patch(
      { items: { add: [{ variantId: cumin.id, quantity: 1 }] } },
      query,
    );
    expect(error).toBeNull();
    expect(added?.lines).toMatchObject([
      { variantId: scarce.id, issue: "INSUFFICIENT_STOCK", available: 3 },
      { variantId: cumin.id, issue: null },
    ]);
    const raised = await cart.patch(
      { items: { set: [{ id: scarceLine, quantity: 6 }] } },
      query,
    );
    expect(raised.error).toMatchObject({
      status: 409,
      value: { code: "INSUFFICIENT_STOCK", available: 3 },
    });
    const { data: lowered } = await cart.patch(
      { items: { set: [{ id: scarceLine, quantity: 4 }] } },
      query,
    );
    expect(lowered?.lines).toMatchObject([
      { quantity: 4, issue: "INSUFFICIENT_STOCK", available: 3 },
      { variantId: cumin.id, issue: null },
    ]);
  });

  test("lowers a short line and adds another product in one call, as in two", async () => {
    const api = await shopper();
    const [[first, second], cumin] = await Promise.all([
      createSharedVariants(testDb, { quantity: 1000, usages: [100, 100] }),
      createTestVariant(testDb),
    ]);
    expectDefined(first);
    expectDefined(second);
    const { cart } = api.stores({ storeId: spiceWorldStoreId });
    const query = { query: { locale: LOCALE } };
    const { data: held } = await cart.patch(
      { items: { add: [{ variantId: first.id, quantity: 6 }] } },
      query,
    );
    const firstLine = held?.lines[0]?.id;
    expectDefined(firstLine);
    const { error: refused } = await cart.patch(
      { items: { add: [{ variantId: second.id, quantity: 4 }] } },
      query,
    );
    expect(refused).toBeNull();
    const other = (await shopper()).stores({ storeId: spiceWorldStoreId });
    await other.cart.patch(
      { items: { add: [{ variantId: first.id, quantity: 5 }] } },
      query,
    );
    const { data: placed } = await other.checkout.post(
      { shippingAddress },
      query,
    );
    expectDefined(placed);
    const { data, error } = await cart.patch(
      {
        items: {
          set: [{ id: firstLine, quantity: 2 }],
          add: [{ variantId: cumin.id, quantity: 1 }],
        },
      },
      query,
    );
    expect(error).toBeNull();
    expect(data?.lines).toMatchObject([
      { variantId: first.id, quantity: 2, issue: null },
      { variantId: second.id, quantity: 4, issue: "INSUFFICIENT_STOCK" },
      { variantId: cumin.id, quantity: 1, issue: null },
    ]);
  });

  test("refuses an empty or repeated guest quote", async () => {
    const guest = treaty(cartRouter);
    const variant = await createTestVariant(testDb);
    const empty = await guest
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post({ items: [] }, { query: { locale: LOCALE } });
    expect(empty.error).toMatchObject({ status: 422 });
    const repeated = await guest
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post(
        {
          items: [
            { variantId: variant.id, quantity: 1 },
            { variantId: variant.id, quantity: 2 },
          ],
        },
        { query: { locale: LOCALE } },
      );
    expect(repeated.error).toMatchObject({ status: 422 });
  });

  test("holds at most 100 lines", async () => {
    const api = await shopper();
    const [product] = await createTestProducts(testDb, 1);
    expectDefined(product);
    const variants = await Promise.all(
      Array.from({ length: 101 }, () =>
        insertVariant(testDb.db, {
          productId: product.id,
          price: 100,
          sku: crypto.randomUUID(),
        }),
      ),
    );
    const [last, ...hundred] = variants;
    expectDefined(last);
    const merged = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.merge.post(
        {
          items: hundred.map(({ id }) => ({ variantId: id, quantity: 1 })),
        },
        { query: { locale: LOCALE } },
      );
    expect(merged.data?.cart.lines).toHaveLength(100);
    const { error } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        {
          items: { add: [{ variantId: last.id, quantity: 1 }] },
        },
        { query: { locale: LOCALE } },
      );
    expect(error).toMatchObject({ status: 409, value: { code: "CART_FULL" } });
  });

  test("adds to the held quantity, even from concurrent calls", async () => {
    const api = await shopper();
    const variant = await createTestVariant(testDb);
    await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: { add: [{ variantId: variant.id, quantity: 1 }] },
      },
      { query: { locale: LOCALE } },
    );
    const adds = await Promise.all(
      Array.from({ length: 2 }, () =>
        api.stores({ storeId: spiceWorldStoreId }).cart.patch(
          {
            items: { add: [{ variantId: variant.id, quantity: 1 }] },
          },
          { query: { locale: LOCALE } },
        ),
      ),
    );
    expect(adds.map(({ error }) => error)).toEqual([null, null]);
    const { data } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({ query: { locale: LOCALE } });
    expect(data?.lines).toMatchObject([{ variantId: variant.id, quantity: 3 }]);
    const id = data?.lines[0]?.id;
    expectDefined(id);
    const both = await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: {
          add: [{ variantId: variant.id, quantity: 1 }],
          set: [{ id, quantity: 1 }],
        },
      },
      { query: { locale: LOCALE } },
    );
    expect(both.data?.lines).toMatchObject([{ id, quantity: 2 }]);
    const over = await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: { add: [{ variantId: variant.id, quantity: 10_000 }] },
      },
      { query: { locale: LOCALE } },
    );
    expect(over.error).toMatchObject({
      status: 422,
      value: { code: "QUANTITY_TOO_LARGE" },
    });
  });

  test("serializes concurrent patches of one cart", async () => {
    const api = await shopper();
    const [cumin, paprika] = await Promise.all([
      createTestVariant(testDb, { stock: 100 }),
      createTestVariant(testDb, { stock: 100 }),
    ]);
    const patches = await Promise.all(
      Array.from({ length: 6 }, (_, index) =>
        api.stores({ storeId: spiceWorldStoreId }).cart.patch(
          {
            items: {
              add: (index % 2 ? [cumin, paprika] : [paprika, cumin]).map(
                ({ id }) => ({ variantId: id, quantity: index + 1 }),
              ),
            },
          },
          { query: { locale: LOCALE } },
        ),
      ),
    );
    expect(patches.map(({ error }) => error)).toEqual(
      Array.from({ length: 6 }, () => null),
    );
  });

  test("treats the shopper's own abandoned checkout as releasable", async () => {
    const api = await shopper();
    const variant = await createTestVariant(testDb, { price: 2000 });
    const code = await createDiscount({
      kind: "AMOUNT",
      amounts: [{ currency: "EUR", value: 500, minSubtotal: 0 }],
      appliesTo: "ORDER",
      oncePerCustomer: true,
    });
    await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: { add: [{ variantId: variant.id, quantity: 1 }] },
        discountCode: code,
      },
      { query: { locale: LOCALE } },
    );
    const first = await api
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post({ shippingAddress }, { query: { locale: LOCALE } });
    expectDefined(first.data);
    const { data: held } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({
        query: { locale: LOCALE },
      });
    expect(held?.discount?.problem).toBeString();

    await testDb.db
      .update(orderTable)
      .set({ createdAt: sql`now() - interval '1 minute'` })
      .where(eq(orderTable.id, first.data.order.id));
    const { data: released } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({
        query: { locale: LOCALE },
      });
    expect(released).toMatchObject({
      discount: { code, problem: null },
      discountAmount: 500,
      blockedBy: null,
    });
    const reapplied = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch({ discountCode: code }, { query: { locale: LOCALE } });
    expect(reapplied.error).toBeNull();
    const second = await api
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post({ shippingAddress }, { query: { locale: LOCALE } });
    expect(second.error).toBeNull();
    expect(second.data?.order).toMatchObject({
      discountCode: code,
      discountAmount: 500,
    });
  });

  test("keeps the cart until the shopper confirms a doubtful address", async () => {
    const api = await shopper();
    const variant = await createTestVariant(testDb);
    await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: { add: [{ variantId: variant.id, quantity: 1 }] },
      },
      { query: { locale: LOCALE } },
    );
    const address = { ...shippingAddress, line1: DOUBTFUL_STREET };
    const asked = await api
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post(
        { shippingAddress: address },
        { query: { locale: LOCALE } },
      );
    expect(asked.error).toMatchObject({
      status: 409,
      value: { code: "ADDRESS_UNCONFIRMED" },
    });
    const { data: kept } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({
        query: { locale: LOCALE },
      });
    expect(kept?.lines).toHaveLength(1);
    const placed = await api
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post(
        { shippingAddress: address, addressConfirmed: true },
        { query: { locale: LOCALE } },
      );
    expect(placed.status).toBe(201);
  });

  test("a customer back from Stripe finds the last unit in their cart and buys it, nobody else does", async () => {
    const [back, other] = await Promise.all([shopper(), shopper()]);
    const variant = await createTestVariant(testDb, { stock: 1 });
    const query = { query: { locale: LOCALE } };
    const fill = ({ stores }: typeof back) =>
      stores({ storeId: spiceWorldStoreId }).cart.patch(
        { items: { add: [{ variantId: variant.id, quantity: 1 }] } },
        query,
      );
    const cartOf = async ({ stores }: typeof back) =>
      (await stores({ storeId: spiceWorldStoreId }).cart.get(query)).data;
    const checkout = ({ stores }: typeof back) =>
      stores({ storeId: spiceWorldStoreId }).checkout.post(
        { shippingAddress },
        query,
      );
    await Promise.all([fill(back), fill(other)]);
    const { data: left } = await checkout(back);
    expectDefined(left);
    await testDb.db
      .update(orderTable)
      .set({ createdAt: sql`now() - interval '1 minute'` })
      .where(eq(orderTable.id, left.order.id));

    expect(await cartOf(back)).toMatchObject({
      lines: [{ variantId: variant.id, issue: null }],
      blockedBy: null,
    });
    expect(await cartOf(other)).toMatchObject({
      lines: [{ issue: "INSUFFICIENT_STOCK", available: 0 }],
    });
    expect((await fill(back)).error).toMatchObject({
      status: 409,
      value: { code: "INSUFFICIENT_STOCK", available: 1 },
    });

    const { data: again, error } = await checkout(back);
    expect(error).toBeNull();
    expectDefined(again);
    expect(stripe.statuses.get(await sessionOf(testDb, left.order.id))).toBe(
      "expired",
    );
    expect((await checkout(other)).error).toMatchObject({
      value: { code: "INSUFFICIENT_STOCK" },
    });
  });

  test("sends Stripe back to the calling shop and refuses other origins", async () => {
    const shop = "http://localhost:4173";
    const api = treaty(cartRouter, {
      headers: {
        cookie: await createSessionCookie(testDb, "customer"),
        [PUBLIC_ORIGIN_HEADER]: shop,
      },
    });
    const variant = await createTestVariant(testDb);
    await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: { add: [{ variantId: variant.id, quantity: 1 }] },
      },
      { query: { locale: LOCALE } },
    );
    const { error } = await api
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post({ shippingAddress }, { query: { locale: LOCALE } });
    expect(error).toBeNull();
    expect(stripe.create).toHaveBeenCalledWith(
      expect.objectContaining({
        success_url: `${shop}/${LOCALE}/checkout/success`,
        cancel_url: `${shop}/${LOCALE}/cart`,
      }),
    );
    const direct = treaty(cartRouter, {
      headers: { cookie: await createSessionCookie(testDb, "customer") },
    });
    const refused = await direct
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post({ shippingAddress }, { query: { locale: LOCALE } });
    expect(refused.error).toMatchObject({
      status: 403,
      value: { code: "SHOP_ORIGIN_REQUIRED" },
    });
  });

  test("refuses a checkout from a domain its store no longer serves", async () => {
    const host = `shop-${randomLowerString(10)}.example.com`;
    await serveDomains(testDb, spiceWorldStoreId, { add: [host] });
    const api = treaty(cartRouter, {
      headers: {
        cookie: await createSessionCookie(testDb, "customer"),
        [PUBLIC_ORIGIN_HEADER]: `https://${host}`,
      },
    });
    const variant = await createTestVariant(testDb);
    await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { add: [{ variantId: variant.id, quantity: 1 }] } },
        { query: { locale: LOCALE } },
      );
    await serveDomains(testDb, spiceWorldStoreId, { remove: [host] });
    const { error } = await api
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post({ shippingAddress }, { query: { locale: LOCALE } });
    expect(error).toMatchObject({
      status: 403,
      value: { code: "SHOP_ORIGIN_REQUIRED" },
    });
  });

  test("checks out the cart and removes what was paid", async () => {
    const api = await shopper();
    const [kept, bought] = await Promise.all([
      createTestVariant(testDb, { price: 2000 }),
      createTestVariant(testDb, { price: 3000 }),
    ]);
    const code = await createDiscount({
      kind: "AMOUNT",
      amounts: [{ currency: "EUR", value: 500, minSubtotal: 0 }],
      appliesTo: "ORDER",
    });
    const empty = await api
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post({ shippingAddress }, { query: { locale: LOCALE } });
    expect(empty.error).toMatchObject({
      status: 409,
      value: { code: "CART_EMPTY" },
    });
    await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: { add: [{ variantId: kept.id, quantity: 3 }] },
      },
      { query: { locale: LOCALE } },
    );
    await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: { add: [{ variantId: bought.id, quantity: 1 }] },
      },
      { query: { locale: LOCALE } },
    );
    await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch({ discountCode: code }, { query: { locale: LOCALE } });
    const { data: quoted } = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({
        query: { locale: LOCALE },
      });
    const { data, error } = await api
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post({ shippingAddress }, { query: { locale: LOCALE } });
    expect(error).toBeNull();
    expectDefined(data);
    expect(data.order).toMatchObject({
      totalAmount: quoted?.totalAmount,
      discountCode: code,
      discountAmount: 500,
    });

    await api.stores({ storeId: spiceWorldStoreId }).cart.patch(
      {
        items: { add: [{ variantId: kept.id, quantity: 2 }] },
      },
      { query: { locale: LOCALE } },
    );
    await orderService.handleOrderPaid(
      await sessionOf(testDb, data.order.id),
      data.order.id,
      `pi_${data.order.id}`,
      data.order.totalAmount,
    );
    const after = await api
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({ query: { locale: LOCALE } });
    expect(after.data).toMatchObject({
      lines: [{ variantId: kept.id, quantity: 2 }],
      discount: null,
    });
  });
});
