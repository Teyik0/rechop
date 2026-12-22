import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { collectionRouter } from "@rechop/server/modules/collections";
import { discountRouter } from "@rechop/server/modules/discounts";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";

import { priced, spiceWorldStoreId, testDb } from "./setup";
import {
  createMember,
  createSessionCookie,
  createTestCategory,
  expectDefined,
  expectNoDrift,
  expectSingle,
  file,
  FR_SHIPPING,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  ownStock,
  randomLowerString,
  shippingAddress,
  shopperAt,
  translated,
} from "./utils/helper";
import { serveDomains } from "./utils/stores";

await mockUtapi();
const image = `${import.meta.dir}/public/cumin.webp`;
const query = { query: { locale: LOCALE } };
const member = { headers: { cookie: await createSessionCookie(testDb) } };
const { products } = treaty(productsRouter, member);
const { stores } = treaty(storeRouter, member);
const { collections } = treaty(collectionRouter, member);
const { discounts } = treaty(discountRouter, member);
const anyone = treaty(storeRouter);

let stripe: Awaited<ReturnType<typeof mockStripe>>;

beforeAll(async () => {
  stripe = await mockStripe();
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
});

const createProduct = async () => {
  const category = await createTestCategory({ testDb });
  const { data, error } = await products.post({
    translations: translated(`cumin ${randomLowerString(8)}`),
    status: "PUBLISHED",
    categoryId: category.id,
    images: [{ position: 0, file: file(image) }],
    ...ownStock([
      {
        prices: priced(500),
        inventory: { quantity: 10 },
        attributeValueIds: [],
      },
    ]),
  });
  expect(error).toBeNull();
  expectSingle(data);
  const [variant] = data.variants;
  expectDefined(variant);
  return { ...data, variant };
};

const openShop = async () => {
  const handle = `shop-${randomLowerString(10)}`;
  const { data: store, error } = await stores.post({
    name: `Shop ${handle}`,
    handle,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency: "EUR",
    shipping: FR_SHIPPING,
    prices: { shareWith: spiceWorldStoreId },
  });
  expect(error).toBeNull();
  expectDefined(store);
  const host = `${handle}.example.com`;
  await serveDomains(testDb, store.id, { add: [host] });
  const headers = {
    cookie: await createSessionCookie(testDb, "customer"),
    [PUBLIC_ORIGIN_HEADER]: originOf(host),
  };
  return {
    id: store.id,
    version: store.version,
    shop: anyone.stores({ storeId: store.id }),
    ...(await shopperAt(headers, store.id)),
  };
};

const shelved = async (
  { shop }: Awaited<ReturnType<typeof openShop>>,
  ids: string[],
) => {
  const { data, error } = await shop.products.get({
    query: { locale: LOCALE, ids, take: ids.length },
  });
  expect(error).toBeNull();
  return (data ?? []).map(({ id }) => id).toSorted();
};

const pageStatus = async (
  { shop }: Awaited<ReturnType<typeof openShop>>,
  id: string,
) => (await shop.products({ id }).get(query)).status;

describe.concurrent("Store assortment", () => {
  test("a store sells everything but the products removed from it", async () => {
    const [store, other, kept, removed] = await Promise.all([
      openShop(),
      openShop(),
      createProduct(),
      createProduct(),
    ]);
    const both = [kept.id, removed.id].toSorted();
    expect(await shelved(store, both)).toEqual(both);
    const { error: held } = await store.cart.patch(
      { items: { add: [{ variantId: removed.variant.id, quantity: 1 }] } },
      query,
    );
    expect(held).toBeNull();

    const { data: edited, error } = await stores({ storeId: store.id }).patch(
      {
        products: { remove: [removed.id] },
      },
      { headers: { "x-version": store.version } },
    );
    expect(error).toBeNull();
    expectDefined(edited);
    expect(edited).toMatchObject({ assortment: "ALL", exceptions: 1 });
    const again = await stores({ storeId: store.id }).patch(
      {
        products: { remove: [removed.id] },
      },
      { headers: { "x-version": edited.version } },
    );
    expect(again.data).toMatchObject({
      exceptions: 1,
      version: edited.version,
    });

    expect(await shelved(store, both)).toEqual([kept.id]);
    expect(await shelved(other, both)).toEqual(both);
    expect(await pageStatus(store, removed.id)).toBe(404);
    expect(await pageStatus(store, kept.id)).toBe(200);
    expect(await pageStatus(other, removed.id)).toBe(200);

    const { data: cart } = await store.cart.get(query);
    expect(cart).toMatchObject({
      lines: [{ variantId: removed.variant.id, issue: "UNAVAILABLE" }],
      subtotalAmount: 0,
    });
    const added = await store.cart.patch(
      { items: { add: [{ variantId: removed.variant.id, quantity: 2 }] } },
      query,
    );
    expect(added.error).toMatchObject({
      status: 409,
      value: { code: "VARIANT_NOT_AVAILABLE" },
    });
    const refused = await store.order({
      items: [{ variantId: removed.variant.id, quantity: 1 }],
      shippingAddress,
      locale: LOCALE,
    });
    expect(refused.error).toMatchObject({
      status: 409,
      value: { code: "VARIANT_NOT_AVAILABLE" },
    });
    const sold = await other.order({
      items: [{ variantId: removed.variant.id, quantity: 1 }],
      shippingAddress,
      locale: LOCALE,
    });
    expect(sold.error).toBeNull();

    const listed = (assortment?: "in" | "out") =>
      products.get({
        query: {
          locale: LOCALE,
          storeId: store.id,
          ids: both,
          take: 2,
          sortBy: "name",
          ...(assortment && { assortment }),
        },
      });
    const { data: all } = await listed();
    expect(
      Object.fromEntries((all ?? []).map(({ id, carried }) => [id, carried])),
    ).toEqual({ [kept.id]: true, [removed.id]: false });
    expect(all?.map(({ priceMin }) => priceMin)).toEqual([500, 500]);
    expect((await listed("in")).data?.map(({ id }) => id)).toEqual([kept.id]);
    expect((await listed("out")).data?.map(({ id }) => id)).toEqual([
      removed.id,
    ]);
    const { data: facets } = await products.facets.get({
      query: { locale: LOCALE, storeId: store.id, assortment: "out" },
    });
    expect(facets?.status.ALL).toEqual({ count: 1, more: false });

    const { data: back } = await stores({ storeId: store.id }).patch(
      {
        products: { add: [removed.id] },
      },
      { headers: { "x-version": edited.version } },
    );
    expect(back).toMatchObject({ exceptions: 0 });
    expect(await shelved(store, both)).toEqual(both);
    expect(await pageStatus(store, removed.id)).toBe(200);
  });

  test("a selected store sells only what it was given, and a new product stays out", async () => {
    const [store, chosen, left] = await Promise.all([
      openShop(),
      createProduct(),
      createProduct(),
    ]);
    const { data: selected, error } = await stores({
      storeId: store.id,
    }).patch(
      { assortment: "SELECTED", products: { add: [chosen.id] } },
      { headers: { "x-version": store.version } },
    );
    expect(error).toBeNull();
    expectDefined(selected);
    expect(selected).toMatchObject({ assortment: "SELECTED", exceptions: 1 });

    const later = await createProduct();
    const all = [chosen.id, left.id, later.id];
    expect(await shelved(store, all)).toEqual([chosen.id]);
    expect(await pageStatus(store, later.id)).toBe(404);
    const { data: count } = await store.shop.products.count.get();
    expect(count).toBe(1);
    const refused = await store.cart.patch(
      { items: { add: [{ variantId: left.variant.id, quantity: 1 }] } },
      query,
    );
    expect(refused.error).toMatchObject({
      status: 409,
      value: { code: "VARIANT_NOT_AVAILABLE" },
    });
    const { error: taken } = await store.cart.patch(
      { items: { add: [{ variantId: chosen.variant.id, quantity: 1 }] } },
      query,
    );
    expect(taken).toBeNull();

    const { data: emptied } = await stores({ storeId: store.id }).patch(
      {
        products: { remove: [chosen.id] },
      },
      { headers: { "x-version": selected.version } },
    );
    expectDefined(emptied);
    expect(emptied).toMatchObject({ assortment: "SELECTED", exceptions: 0 });
    expect(await shelved(store, all)).toEqual([]);

    const { data: reopened } = await stores({ storeId: store.id }).patch(
      {
        assortment: "ALL",
      },
      { headers: { "x-version": emptied.version } },
    );
    expect(reopened).toMatchObject({ assortment: "ALL", exceptions: 0 });
    expect(await shelved(store, all)).toEqual(all.toSorted());
  });

  test("changing the assortment starts from an empty list", async () => {
    const [store, first, second] = await Promise.all([
      openShop(),
      createProduct(),
      createProduct(),
    ]);
    const { data: all } = await stores({ storeId: store.id }).patch(
      {
        products: { remove: [first.id], add: [second.id] },
      },
      { headers: { "x-version": store.version } },
    );
    expectDefined(all);
    expect(all).toMatchObject({ assortment: "ALL", exceptions: 1 });
    const { data: selected } = await stores({ storeId: store.id }).patch(
      {
        assortment: "SELECTED",
        products: { add: [second.id], remove: [first.id] },
      },
      { headers: { "x-version": all.version } },
    );
    expectDefined(selected);
    expect(selected).toMatchObject({ assortment: "SELECTED", exceptions: 1 });
    expect(await shelved(store, [first.id, second.id])).toEqual([second.id]);
    const same = await stores({ storeId: store.id }).patch(
      {
        assortment: "SELECTED",
      },
      { headers: { "x-version": selected.version } },
    );
    expect(same.data).toMatchObject({
      exceptions: 1,
      version: selected.version,
    });
  });

  test("a store keeps a pack it carries, whatever it does with the pack's contents", async () => {
    const [store, salt, pepper] = await Promise.all([
      openShop(),
      createProduct(),
      createProduct(),
    ]);
    const { data: pack, error } = await products.post({
      kind: "BUNDLE",
      translations: translated(`duo ${randomLowerString(8)}`),
      status: "PUBLISHED",
      images: [{ position: 0, file: file(image) }],
      variants: [
        {
          prices: priced(900),
          names: named("duo"),
          slots: [
            { quantity: 1, options: [{ variantId: salt.variant.id }] },
            { quantity: 1, options: [{ variantId: pepper.variant.id }] },
          ],
        },
      ],
    });
    expect(error).toBeNull();
    expectDefined(pack);
    const { data: trimmed } = await stores({ storeId: store.id }).patch(
      {
        products: { remove: [salt.id] },
      },
      { headers: { "x-version": store.version } },
    );
    expectDefined(trimmed);
    expect(await pageStatus(store, pack.id)).toBe(200);
    const { data: component } = await store.shop
      .products({ id: salt.id })
      .get(query);
    expect(component).toMatchObject({
      variants: [],
      bundles: [{ id: pack.id }],
    });
    const [variant] = pack.variants;
    expectDefined(variant);
    const { error: bought } = await store.order({
      items: [{ variantId: variant.id, quantity: 1 }],
      shippingAddress,
      locale: LOCALE,
    });
    expect(bought).toBeNull();

    await stores({ storeId: store.id }).patch(
      {
        products: { remove: [pack.id] },
      },
      { headers: { "x-version": trimmed.version } },
    );
    expect(await pageStatus(store, pack.id)).toBe(404);
    expect(await pageStatus(store, salt.id)).toBe(404);
    expect(await pageStatus(store, pepper.id)).toBe(200);
    await expectNoDrift(testDb);
  });

  test("never promises a gift the store does not sell", async () => {
    const [store, spice, gift] = await Promise.all([
      openShop(),
      createProduct(),
      createProduct(),
    ]);
    const promote = async (codes?: { code: string }) => {
      const { data, error } = await discounts.post({
        translations: named(`gift ${randomLowerString(8)}`),
        kind: "BUY_GET",
        amounts: [{ currency: "EUR", minSubtotal: 1000 }],
        percent: 100,
        appliesTo: "ITEMS",
        getQuantity: 1,
        gift: true,
        targets: [
          { variantId: spice.variant.id, role: "BUY" },
          { variantId: gift.variant.id, role: "GET" },
        ],
        ...(codes ? { codes } : { automatic: true }),
      });
      expect(error).toBeNull();
      expectDefined(data);
      return data.id;
    };
    const code = `G${randomLowerString(10).toUpperCase()}`;
    const promoId = await promote();
    await promote({ code });
    const quote = async (quantity: number) => {
      const { data, error } = await store.cart.quote.post(
        { items: [{ variantId: spice.variant.id, quantity }] },
        query,
      );
      expect(error).toBeNull();
      expectDefined(data);
      return data;
    };
    const statusIn = ({ promotions }: Awaited<ReturnType<typeof quote>>) =>
      promotions.find(({ discountId }) => discountId === promoId)?.status;
    expect(statusIn(await quote(1))).toBe("almost");
    expect(statusIn(await quote(2))).toBe("applied");
    const { error: held } = await store.cart.patch(
      {
        items: { add: [{ variantId: spice.variant.id, quantity: 2 }] },
        discountCode: code,
      },
      query,
    );
    expect(held).toBeNull();

    await stores({ storeId: store.id }).patch(
      {
        products: { remove: [gift.id] },
      },
      { headers: { "x-version": store.version } },
    );
    expect(statusIn(await quote(1))).toBeUndefined();
    const reached = await quote(2);
    expect(statusIn(reached)).toBeUndefined();
    expect(reached).toMatchObject({ blockedBy: null, discountAmount: 0 });
    expect(reached.lines).toHaveLength(1);
    const { data: cart } = await store.cart.get(query);
    expect(cart?.discount).toMatchObject({
      code,
      problem: "This store does not sell the gift of this code",
      missing: null,
    });
  });

  test("hides the comments and the picks of what a store does not sell", async () => {
    const [store, salt, pepper] = await Promise.all([
      openShop(),
      createProduct(),
      createProduct(),
    ]);
    const { data: collection } = await collections.post({
      handle: `choice-${randomLowerString(10)}`,
      translations: named("picks"),
      productIds: [salt.id],
    });
    expectDefined(collection);
    const pack = (status: "PUBLISHED" | "DRAFT") =>
      products.post({
        kind: "BUNDLE",
        translations: translated(`choix ${randomLowerString(8)}`),
        status,
        images: [{ position: 0, file: file(image) }],
        variants: [
          {
            prices: priced(900),
            names: named("choix"),
            slots: [
              { quantity: 1, options: [{ collectionId: collection.id }] },
              { quantity: 1, options: [{ variantId: pepper.variant.id }] },
            ],
          },
        ],
      });
    const [{ data: sold, error }, { data: draft }] = await Promise.all([
      pack("PUBLISHED"),
      pack("DRAFT"),
    ]);
    expect(error).toBeNull();
    expectDefined(sold);
    expectDefined(draft);
    const [option] =
      sold.kind === "BUNDLE" ? (sold.variants[0]?.slots[0]?.options ?? []) : [];
    const optionId = option?.id;
    expectDefined(optionId);
    const picks = () =>
      store.shop.products({ id: sold.id }).picks({ optionId }).get(query);
    const comments = (id: string) =>
      store.shop.products({ id }).comments.get({ query: {} });
    expect((await picks()).data?.picks.map((pick) => pick.variantId)).toEqual([
      salt.variant.id,
    ]);
    expect((await comments(pepper.id)).status).toBe(200);

    const { data: trimmed } = await stores({ storeId: store.id }).patch(
      {
        products: { remove: [pepper.id] },
      },
      { headers: { "x-version": store.version } },
    );
    expectDefined(trimmed);
    expect(await pageStatus(store, pepper.id)).toBe(200);
    expect((await comments(pepper.id)).status).toBe(200);

    await stores({ storeId: store.id }).patch(
      {
        products: { remove: [sold.id] },
      },
      { headers: { "x-version": trimmed.version } },
    );
    expect((await picks()).status).toBe(404);
    expect((await comments(sold.id)).status).toBe(404);
    expect(await pageStatus(store, pepper.id)).toBe(404);
    expect((await comments(pepper.id)).status).toBe(404);
    expect(await pageStatus(store, salt.id)).toBe(200);
  });

  test("lists stores without counting their exceptions, and counts them for one store", async () => {
    const [store, product] = await Promise.all([openShop(), createProduct()]);
    await stores({ storeId: store.id }).patch(
      {
        products: { remove: [product.id] },
      },
      { headers: { "x-version": store.version } },
    );
    const { data: listed } = await stores.get();
    const item = listed?.find(({ id }) => id === store.id);
    expect(item).toMatchObject({ assortment: "ALL" });
    expect(item).not.toHaveProperty("exceptions");
    const { data: one } = await stores({ storeId: store.id }).get();
    expect(one).toMatchObject({ assortment: "ALL", exceptions: 1 });
  });

  test("refuses a product that does not exist, another merchant's, and a filter without its store", async () => {
    const [store, product] = await Promise.all([openShop(), createProduct()]);
    const ghost = Bun.randomUUIDv7();
    const gone = Bun.randomUUIDv7();
    const unknown = await stores({ storeId: store.id }).patch(
      {
        name: "Renamed in vain",
        products: { add: [ghost], remove: [product.id, gone] },
      },
      { headers: { "x-version": store.version } },
    );
    expect(unknown.error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            {
              code: "PRODUCT_NOT_FOUND",
              field: "products",
              ids: [ghost, gone],
            },
          ],
        },
      },
    });
    const both = await stores({ storeId: store.id }).patch(
      {
        prices: { shareWith: ghost },
        products: { add: [ghost] },
      },
      { headers: { "x-version": store.version } },
    );
    expect(both.error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            { code: "STORE_NOT_FOUND", field: "prices", ids: [ghost] },
            { code: "PRODUCT_NOT_FOUND", field: "products", ids: [ghost] },
          ],
        },
      },
    });
    const { data: untouched } = await stores({ storeId: store.id }).get();
    expect(untouched).toMatchObject({ exceptions: 0 });
    expect(untouched?.name).not.toBe("Renamed in vain");

    const twice = await stores({ storeId: store.id }).patch(
      {
        products: { add: [product.id], remove: [product.id] },
      },
      { headers: { "x-version": store.version } },
    );
    expect(twice.error?.status).toBe(422);

    const stranger = await createMember(testDb);
    const theirs = treaty(storeRouter, {
      headers: { cookie: stranger.cookie },
    }).stores;
    const foreign = await theirs({ storeId: store.id }).patch(
      {
        products: { add: [product.id] },
      },
      { headers: { "x-version": store.version } },
    );
    expect(foreign.error?.status).toBe(404);
    const { data: own, error: opened } = await theirs.post({
      name: "Elsewhere",
      handle: `shop-${randomLowerString(10)}`,
      locales: [LOCALE],
      defaultLocale: LOCALE,
      currency: "EUR",
    });
    expect(opened).toBeNull();
    expectDefined(own);
    const stolen = await theirs({ storeId: own.id }).patch(
      {
        products: { remove: [product.id] },
      },
      { headers: { "x-version": own.version } },
    );
    expect(stolen.error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [{ code: "PRODUCT_NOT_FOUND", ids: [product.id] }],
        },
      },
    });

    const filtered = await products.get({
      query: { locale: LOCALE, assortment: "in" },
    });
    expect(filtered.error).toMatchObject({
      status: 422,
      value: { code: "ASSORTMENT_WITHOUT_STORE" },
    });
    const counted = await products.facets.get({
      query: { locale: LOCALE, assortment: "out" },
    });
    expect(counted.error).toMatchObject({
      status: 422,
      value: { code: "ASSORTMENT_WITHOUT_STORE" },
    });
  });

  test("a checkout and a removal of its product never both win unnoticed", async () => {
    const [store, product] = await Promise.all([openShop(), createProduct()]);
    const [removal, checkout] = await Promise.all([
      stores({ storeId: store.id }).patch(
        {
          products: { remove: [product.id] },
        },
        { headers: { "x-version": store.version } },
      ),
      store.order({
        items: [{ variantId: product.variant.id, quantity: 1 }],
        shippingAddress,
        locale: LOCALE,
      }),
    ]);
    expect(removal.error).toBeNull();
    expect([201, 409]).toContain(checkout.status);
    if (checkout.error) {
      expect(checkout.error.value).toMatchObject({
        code: "VARIANT_NOT_AVAILABLE",
      });
    }
    const after = await store.order({
      items: [{ variantId: product.variant.id, quantity: 1 }],
      shippingAddress,
      locale: LOCALE,
    });
    expect(after.error).toMatchObject({
      status: 409,
      value: { code: "VARIANT_NOT_AVAILABLE" },
    });
    await expectNoDrift(testDb);
  });
});
