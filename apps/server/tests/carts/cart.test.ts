import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { cartRouter } from "@rechop/server/modules/carts";
import { discountRouter } from "@rechop/server/modules/discounts";
import type * as DiscountModel from "@rechop/server/modules/discounts/model";
import { productsRouter } from "@rechop/server/modules/products";
import { eq } from "drizzle-orm";

import { productTable } from "../../drizzle/schema";
import { priced, spiceWorldStoreId, termsId, testDb } from "../setup";
import { DOUBTFUL_STREET } from "../utils/address-validation";
import {
  createSessionCookie,
  createSharedVariants,
  createTestVariant,
  delivery,
  deliveryTo,
  expectDefined,
  LOCALE,
  mockStripe,
  named,
  pagesOf,
  payOrder,
  randomLowerString,
  sessionOf,
  shopOrigin,
  shopPages,
} from "../utils/helper";
import { shopperHeaders } from "../utils/shoppers";
import { serveDomains } from "../utils/stores";

const adminHeaders = { cookie: await createSessionCookie(testDb) };
const admin = treaty(discountRouter, { headers: adminHeaders });
const catalog = treaty(productsRouter, { headers: adminHeaders });

const shopper = async () =>
  treaty(cartRouter, { headers: await shopperHeaders() });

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

const store = (api: Awaited<ReturnType<typeof shopper>>) =>
  api.stores({ storeId: spiceWorldStoreId });
const query = { query: { locale: LOCALE } };
const one = (variantId: string, quantity = 1) => [{ variantId, quantity }];

describe.concurrent("cart", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  test("answers 404 on the routes of the server cart, gone", async () => {
    const headers = await shopperHeaders();
    const variant = await createTestVariant(testDb);
    const base = `http://localhost/stores/${spiceWorldStoreId}/cart`;
    const json = { ...headers, "content-type": "application/json" };
    const items = one(variant.id);
    const answers = await Promise.all([
      cartRouter.handle(new Request(`${base}?locale=${LOCALE}`, { headers })),
      cartRouter.handle(
        new Request(`${base}?locale=${LOCALE}`, {
          method: "PATCH",
          headers: json,
          body: JSON.stringify({ items: { add: items } }),
        }),
      ),
      cartRouter.handle(
        new Request(`${base}/merge?locale=${LOCALE}`, {
          method: "POST",
          headers: json,
          body: JSON.stringify({ items }),
        }),
      ),
    ]);
    expect(answers.map(({ status }) => status)).toEqual([404, 404, 404]);
  });

  test("prices the items sent, with no line kept on the server", async () => {
    const api = await shopper();
    const variant = await createTestVariant(testDb, { price: 1200 });
    const { data, error } = await store(api).cart.quote.post(
      { items: one(variant.id, 2) },
      query,
    );
    expect(error).toBeNull();
    expect(data).toMatchObject({
      lines: [
        {
          id: null,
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

  test("follows product changes without a copy to refresh", async () => {
    const api = await shopper();
    const variant = await createTestVariant(testDb, { price: 1000 });
    const quote = async () =>
      (await store(api).cart.quote.post({ items: one(variant.id) }, query))
        .data;

    const repriced = await catalog.products({ id: variant.productId }).patch(
      {
        variants: {
          update: [{ id: variant.id, prices: { update: priced(1500) } }],
        },
      },
      { headers: { "x-version": await versionOf(variant.productId) } },
    );
    expect(repriced.error).toBeNull();
    expect(await quote()).toMatchObject({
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
    expect(await quote()).toMatchObject({
      lines: [],
      subtotalAmount: 0,
      blockedBy: "The cart is empty",
    });
  });

  test("flags a line whose stock dropped after it was added", async () => {
    const [api, other] = await Promise.all([shopper(), shopper()]);
    const variant = await createTestVariant(testDb, { stock: 5 });
    const { data: placed } = await store(other).checkout.post(
      { ...shopPages, termsId, delivery, items: one(variant.id, 2) },
      query,
    );
    expectDefined(placed);
    const { data } = await store(api).cart.quote.post(
      { items: one(variant.id, 5) },
      query,
    );
    expect(data).toMatchObject({
      lines: [{ issue: "INSUFFICIENT_STOCK", available: 3 }],
      blockedBy: `Insufficient stock for variant ${variant.id}`,
    });
  });

  test("tells a code needs an eligible item", async () => {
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
    const { data } = await store(api).cart.quote.post(
      { items: one(other.id), discountCode: code },
      query,
    );
    expect(data).toMatchObject({
      discount: {
        code,
        problem: "No item of the cart is eligible for this code",
        missing: 0,
      },
      discountAmount: 0,
    });
  });

  test("tells what a code that does not fit yet misses, and applies it once it does", async () => {
    const api = await shopper();
    const variant = await createTestVariant(testDb, { price: 1000 });
    const code = await createDiscount({
      kind: "PERCENT",
      amounts: [{ currency: "EUR", minSubtotal: 3000 }],
      percent: 10,
      appliesTo: "ORDER",
    });
    const { data: short } = await store(api).cart.quote.post(
      { items: one(variant.id), discountCode: code },
      query,
    );
    expect(short).toMatchObject({
      discount: {
        code,
        problem: "This code needs 3000 cents of eligible items",
        missing: 2000,
      },
      discountAmount: 0,
      blockedBy: "This code needs 3000 cents of eligible items",
    });
    const { data } = await store(api).cart.quote.post(
      { items: one(variant.id, 3), discountCode: code },
      query,
    );
    expect(data).toMatchObject({
      discount: { code, problem: null, missing: null },
      lines: [{ discountAmount: 300 }],
      subtotalAmount: 3000,
      discountAmount: 300,
      totalAmount: 3200,
      blockedBy: null,
    });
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
    const { data: account } = await store(api).cart.quote.post(
      { items },
      query,
    );
    const guest = treaty(cartRouter);
    const { data: quoted, error } = await guest
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post({ items }, query);
    expect(error).toBeNull();
    expectDefined(account);
    expect(quoted).toEqual(account);
    const { data: blocked } = await guest
      .stores({ storeId: spiceWorldStoreId })
      .cart.quote.post(
        {
          items: [
            { variantId: short.id, quantity: 2 },
            { variantId: unpublished.id, quantity: 1 },
          ],
        },
        query,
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

  test("refuses an account checkout that sends no items", async () => {
    const api = await shopper();
    const { error } = await store(api).checkout.post(
      { ...shopPages, termsId, delivery },
      query,
    );
    expect(error).toMatchObject({
      status: 409,
      value: { code: "CART_EMPTY" },
    });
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
    const order = { items: one(variant.id), discountCode: code };
    const first = await store(api).checkout.post(
      { ...shopPages, termsId, delivery, ...order },
      query,
    );
    expectDefined(first.data);
    const { data: released } = await store(api).cart.quote.post(order, query);
    expect(released).toMatchObject({
      discount: { code, problem: null },
      discountAmount: 500,
      blockedBy: null,
    });
    const second = await store(api).checkout.post(
      { ...shopPages, termsId, delivery, ...order },
      query,
    );
    expect(second.error).toBeNull();
    expect(second.data?.order).toMatchObject({
      discountCode: code,
      discountAmount: 500,
    });
  });

  test("orders once the shopper confirms a doubtful address", async () => {
    const api = await shopper();
    const variant = await createTestVariant(testDb);
    const doubtful = deliveryTo({ line1: DOUBTFUL_STREET });
    const order = { ...shopPages, termsId, items: one(variant.id) };
    const asked = await store(api).checkout.post(
      { ...order, delivery: doubtful },
      query,
    );
    expect(asked.error).toMatchObject({
      status: 409,
      value: { code: "ADDRESS_UNCONFIRMED" },
    });
    const placed = await store(api).checkout.post(
      { ...order, delivery: doubtful, addressConfirmed: true },
      query,
    );
    expect(placed.status).toBe(201);
  });

  test("a customer back from Stripe finds the last unit in their cart and buys it, nobody else does", async () => {
    const [back, other] = await Promise.all([shopper(), shopper()]);
    const variant = await createTestVariant(testDb, { stock: 1 });
    const items = one(variant.id);
    const quote = async (api: typeof back) =>
      (await store(api).cart.quote.post({ items }, query)).data;
    const checkout = (api: typeof back) =>
      store(api).checkout.post(
        { ...shopPages, termsId, delivery, items },
        query,
      );
    const { data: left } = await checkout(back);
    expectDefined(left);

    expect(await quote(back)).toMatchObject({
      lines: [{ variantId: variant.id, issue: null }],
      blockedBy: null,
    });
    expect(await quote(other)).toMatchObject({
      lines: [{ issue: "INSUFFICIENT_STOCK", available: 0 }],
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
    const headers = await shopperHeaders(shop);
    const api = treaty(cartRouter, { headers });
    const variant = await createTestVariant(testDb);
    const items = one(variant.id);
    const { error } = await api
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post(
        { ...pagesOf(`${shop}/${LOCALE}`), termsId, delivery, items },
        query,
      );
    expect(error).toBeNull();
    expect(stripe.create).toHaveBeenCalledWith(
      expect.objectContaining({
        success_url: `${shop}/${LOCALE}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${shop}/${LOCALE}/cart`,
      }),
      expect.objectContaining({
        stripeAccount: `acct_test_${testDb.shopOrganizationId}`,
      }),
    );
    const elsewhere = treaty(cartRouter, {
      headers: { ...headers, origin: shopOrigin },
    });
    const refused = await elsewhere
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post({ ...shopPages, termsId, delivery, items }, query);
    expect(refused.error).toMatchObject({
      status: 401,
      value: { code: "SESSION_REQUIRED" },
    });
  });

  test("refuses a checkout from a domain its store no longer serves", async () => {
    const host = `shop-${randomLowerString(10)}.example.com`;
    await serveDomains(testDb, spiceWorldStoreId, { add: [host] });
    const api = treaty(cartRouter, {
      headers: await shopperHeaders(`https://${host}`),
    });
    const variant = await createTestVariant(testDb);
    await serveDomains(testDb, spiceWorldStoreId, { remove: [host] });
    const { error } = await api
      .stores({ storeId: spiceWorldStoreId })
      .checkout.post(
        { ...shopPages, termsId, delivery, items: one(variant.id) },
        query,
      );
    expect(error).toMatchObject({
      status: 401,
      value: { code: "SESSION_REQUIRED" },
    });
  });

  test("orders the items and the code sent, at the quoted total", async () => {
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
    const order = {
      items: [
        { variantId: kept.id, quantity: 3 },
        { variantId: bought.id, quantity: 1 },
      ],
      discountCode: code,
    };
    const { data: quoted } = await store(api).cart.quote.post(order, query);
    const { data, error } = await store(api).checkout.post(
      { ...shopPages, termsId, delivery, ...order },
      query,
    );
    expect(error).toBeNull();
    expectDefined(data);
    expect(data.order).toMatchObject({
      totalAmount: quoted?.totalAmount,
      discountCode: code,
      discountAmount: 500,
    });
    await payOrder(data.order);
  });
});
