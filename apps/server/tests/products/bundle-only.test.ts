import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { cartRouter } from "@rechop/server/modules/carts";
import { discountRouter } from "@rechop/server/modules/discounts";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { storeRouter } from "@rechop/server/modules/stores";

import { priced, priceOf, spiceWorldStoreId, testDb } from "../setup";
import {
  createSessionCookie,
  createShopper,
  createTestCategory,
  expectDefined,
  expectNoDrift,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  randomLowerString,
  shippingAddress,
  shopOrigin,
  translated,
} from "../utils/helper";

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const api = treaty(productsRouter, { headers });
const discounts = treaty(discountRouter, { headers });
const visitor = treaty(storeRouter).stores({ storeId: spiceWorldStoreId });
const cumin = `${import.meta.dir}/../public/cumin.webp`;

const shopper = async () =>
  treaty(cartRouter, {
    headers: {
      cookie: await createSessionCookie(testDb, "customer"),
      [PUBLIC_ORIGIN_HEADER]: shopOrigin,
    },
  });

const read = async (id: string) => {
  const { data } = await api
    .products({ id })
    .get({ query: { locale: LOCALE } });
  expectDefined(data);
  const product = data;
  if (product.kind !== "SINGLE") {
    throw new Error("Expected a single product");
  }
  return product;
};

const spice = async (
  variants: { prices: ReturnType<typeof priced>; bundleOnly?: boolean }[],
) => {
  const category = await createTestCategory({
    testDb,
    attributeCount: 1,
    attributeValueCount: 2,
  });
  const values = category.attributes[0]?.values ?? [];
  const { data, error } = await api.products.post({
    translations: translated(`spice ${randomLowerString(8)}`),
    status: "PUBLISHED",
    categoryId: category.id,
    images: [{ position: 0, file: file(cumin) }],
    inventories: [
      { ref: "jar", name: "jar", dimension: "COUNT", quantity: 50 },
    ],
    variants: variants.map((variant, index) => ({
      ...variant,
      attributeValueIds: [values[index]?.id ?? ""],
      stock: [{ ref: "jar", quantityPerUnit: 1 }],
    })),
  });
  expect(error).toBeNull();
  expectDefined(data);
  return { category, product: await read(data.id) };
};

const editVariants = async (
  product: ProductModel.singleResult,
  update: { id: string; bundleOnly: boolean }[],
) => {
  const { data, error } = await api
    .products({ id: product.id })
    .patch(
      { variants: { update } },
      { headers: { "x-version": product.version } },
    );
  expect(error).toBeNull();
  expectDefined(data);
  return await read(data.id);
};

const pack = async (
  variantIds: string[],
  status: ProductModel.productStatus = "PUBLISHED",
) => {
  const { data, error } = await api.products.post({
    kind: "BUNDLE",
    translations: translated(`pack ${randomLowerString(8)}`),
    status,
    images: [{ position: 0, file: file(cumin) }],
    variants: [
      {
        prices: priced(1500),
        names: named("gift box"),
        slots: variantIds.map((variantId) => ({
          quantity: 1,
          options: [{ variantId }],
        })),
      },
    ],
  });
  expect(error).toBeNull();
  expectDefined(data);
  const [variant] = data.variants;
  expectDefined(variant);
  return { ...data, variant };
};

const shopList = async (categoryId: string) => {
  const { data, error } = await visitor.products.get({
    query: { locale: LOCALE, categories: [categoryId] },
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const adminRow = async (categoryId: string) => {
  const { data } = await api.products.get({
    query: { locale: LOCALE, categories: [categoryId] },
  });
  const [row] = data ?? [];
  expectDefined(row);
  return row;
};

const variantsOf = (product: ProductModel.singleResult) => {
  const [first, second] = product.variants.toSorted(
    (a, b) => priceOf(a) - priceOf(b),
  );
  expectDefined(first);
  expectDefined(second);
  return [first, second] as const;
};

describe.concurrent("Variants sold only inside packs", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  it("leaves a pack-only variant out of the shop's price and list", async () => {
    const { category, product } = await spice([
      { prices: priced(300), bundleOnly: true },
      { prices: priced(900) },
    ]);
    const [small, large] = variantsOf(product);
    expect(small).toMatchObject({ bundleOnly: true, bundles: [] });
    expect(large).toMatchObject({ bundleOnly: false });
    expect(product).toMatchObject({ variantCount: 1 });

    const [listed] = await shopList(category.id);
    expect(listed).toMatchObject({ id: product.id, priceMin: 900 });
    expect(listed).not.toHaveProperty("bundleOnlyCount");
    expect(await adminRow(category.id)).toMatchObject({
      bundleOnlyCount: 1,
      unsoldCount: 1,
    });

    const { data: shown } = await visitor
      .products({ id: product.id })
      .get({ query: { locale: LOCALE } });
    expect(shown).toMatchObject({ bundles: [] });
    expect(shown?.variants.map(({ id }) => id)).toEqual([large.id]);
    expect(shown?.variants[0]).not.toHaveProperty("bundleOnly");

    const packOnly = await editVariants(product, [
      { id: large.id, bundleOnly: true },
    ]);
    expect(packOnly).toMatchObject({
      variantCount: 0,
      stockState: "in",
    });
    expect(await shopList(category.id)).toEqual([]);
    const { data: counted } = await visitor.products.count.get({
      query: { status: "PUBLISHED" },
    });
    const { data: all } = await api.products.count.get({
      query: { status: "PUBLISHED" },
    });
    expect(counted).toBeLessThan(all ?? 0);
    expect(await adminRow(category.id)).toMatchObject({
      variantCount: 0,
      bundleOnlyCount: 2,
      unsoldCount: 2,
    });

    const { data: unsold } = await api.products.get({
      query: { locale: LOCALE, bundleOnly: "unsold", take: 100 },
    });
    expect(unsold?.map(({ id }) => id)).toContain(product.id);

    const back = await editVariants(packOnly, [
      { id: small.id, bundleOnly: false },
      { id: large.id, bundleOnly: false },
    ]);
    expect(back).toMatchObject({ variantCount: 2 });
    const [relisted] = await shopList(category.id);
    expect(relisted).toMatchObject({ id: product.id, priceMin: 300 });
    await expectNoDrift(testDb);
  });

  it("shows the published packs that sell a pack-only product", async () => {
    const { category, product } = await spice([
      { prices: priced(300), bundleOnly: true },
      { prices: priced(900), bundleOnly: true },
    ]);
    const [small, large] = variantsOf(product);
    const [published, draft] = await Promise.all([
      pack([small.id]),
      pack([small.id, large.id], "DRAFT"),
    ]);

    const owner = await read(product.id);
    const [held, spare] = variantsOf(owner);
    expect(held.bundles.map(({ id, status }) => ({ id, status }))).toEqual(
      [
        { id: published.id, status: "PUBLISHED" as const },
        { id: draft.id, status: "DRAFT" as const },
      ].toSorted((a, b) => a.id.localeCompare(b.id)),
    );
    expect(spare.bundles).toMatchObject([
      {
        id: draft.id,
        status: "DRAFT",
        translations: { [LOCALE]: { name: draft.translations[LOCALE]?.name } },
      },
    ]);
    expect(await adminRow(category.id)).toMatchObject({
      bundleOnlyCount: 2,
      unsoldCount: 1,
    });
    const { data: some } = await api.products.get({
      query: { locale: LOCALE, bundleOnly: "some", take: 100 },
    });
    expect(some?.map(({ id }) => id)).toContain(product.id);

    const { data: shown } = await visitor
      .products({ id: product.id })
      .get({ query: { locale: LOCALE } });
    expect(shown).toMatchObject({
      variants: [],
      bundles: [
        {
          id: published.id,
          name: published.translations[LOCALE]?.name,
          slug: published.translations[LOCALE]?.slug,
        },
      ],
    });
    expect(await shopList(category.id)).toEqual([]);

    const buyerCart = await shopper();
    const { data: cart, error } = await buyerCart
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { add: [{ variantId: published.variant.id, quantity: 1 }] } },
        { query: { locale: LOCALE } },
      );
    expect(error).toBeNull();
    expect(cart?.lines).toMatchObject([
      { variantId: published.variant.id, issue: null },
    ]);
    const buyer = await createShopper(testDb);
    const { error: placed } = await buyer.orders.checkout.post({
      items: [{ variantId: published.variant.id, quantity: 1 }],
      shippingAddress,
      locale: LOCALE,
    });
    expect(placed).toBeNull();
    await expectNoDrift(testDb);
  });

  it("refuses a pack-only variant alone in the cart and at checkout", async () => {
    const { product } = await spice([
      { prices: priced(300) },
      { prices: priced(900) },
    ]);
    const [small, large] = variantsOf(product);
    const cart = await shopper();
    const { error: kept } = await cart
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { add: [{ variantId: small.id, quantity: 2 }] } },
        { query: { locale: LOCALE } },
      );
    expect(kept).toBeNull();

    await editVariants(product, [
      { id: small.id, bundleOnly: true },
      { id: large.id, bundleOnly: true },
    ]);

    const { error: added } = await cart
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { add: [{ variantId: large.id, quantity: 1 }] } },
        { query: { locale: LOCALE } },
      );
    expect(added).toMatchObject({
      status: 409,
      value: { code: "VARIANT_BUNDLE_ONLY", ids: [large.id] },
    });

    const { data: lines } = await cart
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({
        query: { locale: LOCALE },
      });
    expect(lines?.lines).toMatchObject([
      { variantId: small.id, issue: "BUNDLE_ONLY", available: null },
    ]);
    expect(lines?.blockedBy).toContain("sold only inside packs");

    const { error: checkout } = await cart.account.cart.checkout.post({
      shippingAddress,
      locale: LOCALE,
    });
    expect(checkout).toMatchObject({
      status: 409,
      value: { code: "VARIANT_BUNDLE_ONLY" },
    });
    const buyer = await createShopper(testDb);
    const { error: direct } = await buyer.orders.checkout.post({
      items: [{ variantId: large.id, quantity: 1 }],
      shippingAddress,
      locale: LOCALE,
    });
    expect(direct).toMatchObject({
      status: 409,
      value: { code: "VARIANT_BUNDLE_ONLY", ids: [large.id] },
    });
  });

  it("takes bundleOnly only on a single product's variant", async () => {
    const { product } = await spice([
      { prices: priced(300) },
      { prices: priced(900) },
    ]);
    const [small] = variantsOf(product);
    const box = await pack([small.id], "DRAFT");
    const { error } = await api
      .products({ id: box.id })
      .patch(
        { variants: { update: [{ id: box.variant.id, bundleOnly: true }] } },
        { headers: { "x-version": box.version } },
      );
    expect(error).toMatchObject({
      status: 400,
      value: { code: "VARIANT_KIND_MISMATCH" },
    });
    const { error: posted } = await api.products.post({
      kind: "BUNDLE",
      translations: translated(`pack ${randomLowerString(8)}`),
      status: "DRAFT",
      images: [{ position: 0, file: file(cumin) }],
      variants: [
        {
          prices: priced(1500),
          names: named("gift box"),
          slots: [{ quantity: 1, options: [{ variantId: small.id }] }],
          bundleOnly: true,
        } as ProductModel.bundleVariantCreate,
      ],
    });
    expect(posted?.status).toBe(422);
  });

  it("keeps the version when bundleOnly is sent unchanged", async () => {
    const { product } = await spice([
      { prices: priced(300), bundleOnly: true },
    ]);
    const [variant] = product.variants;
    expectDefined(variant);
    const { data } = await api
      .products({ id: product.id })
      .patch(
        { variants: { update: [{ id: variant.id, bundleOnly: true }] } },
        { headers: { "x-version": product.version } },
      );
    expect(data?.version).toBe(product.version);
  });

  it("lets only admins filter by pack-only variants", async () => {
    const { error } = await visitor.products.get({
      // @ts-expect-error the shop does not filter by pack-only variants
      query: { locale: LOCALE, bundleOnly: "some" },
    });
    expect(error).toMatchObject({ status: 422 });
  });

  it("refuses a pack-only variant as the gift of a promotion", async () => {
    const { product } = await spice([
      { prices: priced(300), bundleOnly: true },
      { prices: priced(900) },
    ]);
    const [packOnly, sold] = variantsOf(product);
    expectDefined(packOnly);
    expectDefined(sold);
    const gift = (variantId: string) =>
      discounts.discounts.post({
        translations: named(`gift ${randomLowerString(6)}`),
        type: "BUY_GET",
        kind: "PERCENT",
        value: 100,
        appliesTo: "ORDER",
        getQuantity: 1,
        automatic: true,
        active: false,
        gift: true,
        targets: [{ variantId, role: "GET" }],
      });
    const refused = await gift(packOnly.id);
    expect(refused.status).toBe(422);
    expect(refused.error?.value).toMatchObject({
      code: "DISCOUNT_GIFT_INVALID",
    });
    const kept = await gift(sold.id);
    expect(kept.error).toBeNull();
    await discounts.discounts({ id: kept.data?.id ?? "" }).delete();
  });
});
