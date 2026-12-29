import { afterAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { MAX_CDN_AGE_MINUTES } from "@rechop/server/lib/cdn";
import { categoryRouter } from "@rechop/server/modules/categories";
import type * as CategoryModel from "@rechop/server/modules/categories/model";
import { collectionRouter } from "@rechop/server/modules/collections";
import { discountRouter } from "@rechop/server/modules/discounts";
import type * as DiscountModel from "@rechop/server/modules/discounts/model";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import { legalRouter } from "@rechop/server/modules/legal";
import { localeRouter } from "@rechop/server/modules/locales";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { storeRouter } from "@rechop/server/modules/stores";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import { eq, inArray } from "drizzle-orm";

import { imageDeletionTable, imageTable, localeTable } from "../drizzle/schema";
import { priced, spiceWorldStoreId, testDb } from "./setup";
import {
  business,
  createMember,
  createSessionCookie,
  createShop,
  createTestCategory,
  createTestProducts,
  createTestStock,
  createTestVariant,
  delivery,
  expectDefined,
  expectNoDrift,
  expireOrder,
  file,
  insertVariant,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  ownStock,
  randomLowerString,
  translated,
} from "./utils/helper";
import { createShopper } from "./utils/shoppers";
import { recordPurges } from "./utils/storefront";
import { serveDomains, SHOP_HOSTS } from "./utils/stores";

await mockUtapi();
const stripe = await mockStripe();
const admin = { headers: { cookie: await createSessionCookie(testDb) } };
const shop = treaty(storeRouter).stores({ storeId: spiceWorldStoreId });
const org = testDb.shopOrganizationId;
const { products } = treaty(productsRouter, admin);
const { categories } = treaty(categoryRouter, admin);
const { collections } = treaty(collectionRouter, admin);
const { discounts } = treaty(discountRouter, admin);
const { locales } = treaty(localeRouter, admin);
const { inventories } = treaty(inventoryRouter, admin);
const image = file(`${import.meta.dir}/public/cumin.webp`);
const at = (version: number) => ({
  headers: { ...admin.headers, "x-version": version },
});

const postPack = async (
  slots: ProductModel.slotOption[],
  status: "DRAFT" | "PUBLISHED" = "DRAFT",
) => {
  const { data, error } = await products.post({
    kind: "BUNDLE",
    translations: translated(`pack ${randomLowerString(8)}`),
    status,
    images: [{ position: 0, file: image }],
    variants: [
      {
        prices: priced(1200),
        names: named("duo box"),
        slots: slots.map((option) => ({ quantity: 1, options: [option] })),
      },
    ],
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

/** A published product whose category has two attributes of two values. */
const catalog = async () => {
  const category = await createTestCategory({
    testDb,
    attributeCount: 2,
    attributeValueCount: 2,
  });
  const [attribute] = category.attributes;
  expectDefined(attribute);
  const [value] = attribute.values;
  expectDefined(value);
  return { category, attribute, value };
};

describe.concurrent("storefront purges", () => {
  afterAll(() => {
    stripe.restore();
  });

  test("repeats each purge once the reads started before the commit are done", async () => {
    const [product] = await createTestProducts(testDb, 1);
    expectDefined(product);
    const { result, stale, everyPurgeSoFar } = await recordPurges(() =>
      products({ id: product.id }).patch(
        {
          translations: {
            update: [{ locale: LOCALE, description: "repeated purge" }],
          },
        },
        { headers: { ...admin.headers, "x-version": product.version } },
      ),
    );
    expect(result.status).toBe(200);
    expect(stale).toEqual([`org:${org}:products`, `product:${product.id}`]);
    await Bun.sleep(5500);
    expect(everyPurgeSoFar().stale).toEqual([...stale, ...stale].toSorted());
  });

  test("drops every page of the merchant's shops, never another merchant's", async () => {
    const { cookie } = await createMember(testDb);
    const other = await createShop(cookie);
    const otherHost = `${randomLowerString(10)}.example`;
    await serveDomains(testDb, other.id, { add: [otherHost] });
    const [product] = await createTestProducts(testDb, 1);
    expectDefined(product);
    const mine = await recordPurges(() =>
      products({ id: product.id }).patch(
        { translations: { update: [{ locale: LOCALE, description: "new" }] } },
        at(product.version),
      ),
    );
    const theirs = await recordPurges(() =>
      treaty(storeRouter, { headers: { cookie } })
        .stores({ storeId: other.id })
        .patch(
          { name: "Renamed" },
          { headers: { "x-version": other.version } },
        ),
    );
    expect([mine.result.status, theirs.result.status]).toEqual([200, 200]);
    expect(mine.hosts).toEqual(
      expect.arrayContaining(SHOP_HOSTS.map((host) => `host:${host}`)),
    );
    expect(mine.hosts).not.toContain(`host:${otherHost}`);
    expect(theirs.hosts).toEqual([`host:${otherHost}`]);
  });

  test("a new legal identity drops the notice of every store of its merchant", async () => {
    const { cookie, organizationId } = await createMember(testDb);
    const own = await createShop(cookie);
    const host = `${randomLowerString(10)}.example`;
    await serveDomains(testDb, own.id, { add: [host] });
    const { result, stale, hosts } = await recordPurges(() =>
      treaty(legalRouter, { headers: { cookie } }).seller.put(business, {
        headers: { "x-version": 0 },
      }),
    );
    expect(result.status).toBe(200);
    expect(stale).toEqual([`org:${organizationId}:seller`]);
    expect(hosts).toEqual([`host:${host}`]);
  });

  test("keeps a replaced image file as long as a CDN copy can show it", async () => {
    const { category } = await catalog();
    const [old] = await testDb.db
      .select()
      .from(imageTable)
      .where(eq(imageTable.id, category.imageId));
    expectDefined(old);
    const { result } = await recordPurges(() =>
      categories({ id: category.id }).patch(
        { file: image },
        at(category.version),
      ),
    );
    expect(result.status).toBe(200);
    const queued = await testDb.db
      .select({ notBefore: imageDeletionTable.notBefore })
      .from(imageDeletionTable)
      .where(
        inArray(imageDeletionTable.fileKey, [
          old.keyThumb,
          old.keyMedium,
          old.keyLarge,
        ]),
      );
    expect(queued).toHaveLength(3);
    for (const { notBefore } of queued) {
      expect(notBefore.getTime()).toBeGreaterThan(
        Date.now() + (MAX_CDN_AGE_MINUTES - 1) * 60_000,
      );
    }
  });

  test("drops a store's pages when what it sells changes, and only refreshes them for its name", async () => {
    const [product] = await createTestProducts(testDb, 1);
    expectDefined(product);
    const opened = await createShop(admin.headers.cookie);
    const { stores } = treaty(storeRouter, admin);
    let { version } = opened;
    const edit = async (body: StoreModel.patchBody) => {
      const { result, stale, gone } = await recordPurges(() =>
        stores({ storeId: opened.id }).patch(body, {
          headers: { "x-version": version },
        }),
      );
      expect(result.error).toBeNull();
      expectDefined(result.data);
      ({ version } = result.data);
      return { stale, gone };
    };
    const page = [`store:${opened.id}`];
    const dropped = { stale: [], gone: page };
    expect(await edit({ name: "Renamed" })).toEqual({ stale: page, gone: [] });
    expect(
      await edit({
        shipping: { create: [{ country: "BE", amount: 700, maxDays: 5 }] },
      }),
    ).toEqual({ stale: page, gone: [] });
    expect(
      await edit({
        shipping: { update: [{ country: "BE", amount: 700, maxDays: 5 }] },
      }),
    ).toEqual({ stale: [], gone: [] });
    expect(await edit({ products: { remove: [product.id] } })).toEqual(dropped);
    expect(await edit({ products: { remove: [product.id] } })).toEqual({
      stale: [],
      gone: [],
    });
    expect(await edit({ assortment: "SELECTED" })).toEqual(dropped);
    expect(await edit({ prices: {} })).toEqual(dropped);
  });

  describe("purges after a product write", () => {
    test("a content change refreshes the page and the listings", async () => {
      const [product] = await createTestProducts(testDb, 1);
      expectDefined(product);
      const { result, stale, gone } = await recordPurges(() =>
        products({ id: product.id }).patch(
          {
            translations: {
              update: [{ locale: LOCALE, description: "new description" }],
            },
          },
          { headers: { ...admin.headers, "x-version": product.version } },
        ),
      );
      expect(result.status).toBe(200);
      expect(stale).toEqual([`org:${org}:products`, `product:${product.id}`]);
      expect(gone).toEqual([]);
    });

    test.each([
      [
        "name",
        {
          translations: {
            update: [
              { locale: LOCALE, name: `renamed ${randomLowerString(8)}` },
            ],
          },
        },
      ],
      ["status", { status: "DRAFT" as const }],
    ])("a new %s drops the page", async (_, body) => {
      const [product] = await createTestProducts(testDb, 1);
      expectDefined(product);
      const { result, stale, gone } = await recordPurges(() =>
        products({ id: product.id }).patch(body, {
          headers: { ...admin.headers, "x-version": product.version },
        }),
      );
      expect(result.status).toBe(200);
      expect(stale).toEqual([`org:${org}:products`]);
      expect(gone).toEqual([`product:${product.id}`]);
    });

    test("a name sent unchanged keeps the page", async () => {
      const [product] = await createTestProducts(testDb, 1);
      expectDefined(product);
      const { result, stale, gone } = await recordPurges(() =>
        products({ id: product.id }).patch(
          {
            translations: {
              update: [
                {
                  locale: LOCALE,
                  name: product.name,
                  description: "new description",
                },
              ],
            },
          },
          { headers: { ...admin.headers, "x-version": product.version } },
        ),
      );
      expect(result.status).toBe(200);
      expect(stale).toEqual([`org:${org}:products`, `product:${product.id}`]);
      expect(gone).toEqual([]);
    });

    test("a product taking an old name drops the page its slug redirected to", async () => {
      const [moved, taker] = await createTestProducts(testDb, 2);
      expectDefined(moved);
      expectDefined(taker);
      await insertVariant(testDb.db, { productId: taker.id, price: 100 });
      const renamed = await products({ id: moved.id }).patch(
        {
          translations: {
            update: [{ locale: LOCALE, name: `moved ${randomLowerString(8)}` }],
          },
        },
        { headers: { ...admin.headers, "x-version": moved.version } },
      );
      expect(renamed.status).toBe(200);
      const { result, stale, gone } = await recordPurges(() =>
        products({ id: taker.id }).patch(
          { translations: { update: [{ locale: LOCALE, name: moved.name }] } },
          { headers: { ...admin.headers, "x-version": taker.version } },
        ),
      );
      expect(result.status).toBe(200);
      expect(stale).toEqual([`org:${org}:products`]);
      expect(gone.toSorted()).toEqual(
        [`product:${taker.id}`, `product:${moved.id}`].toSorted(),
      );
      const { data } = await shop.products
        .slug({ slug: moved.slug })
        .get({ query: { locale: LOCALE } });
      expect(data?.id).toBe(taker.id);
    });

    test("a new product taking an old name drops the page its slug redirected to", async () => {
      const { category, attribute } = await catalog();
      const [moved] = await createTestProducts(testDb, 1);
      expectDefined(moved);
      await products({ id: moved.id }).patch(
        {
          translations: {
            update: [{ locale: LOCALE, name: `moved ${randomLowerString(8)}` }],
          },
        },
        { headers: { ...admin.headers, "x-version": moved.version } },
      );
      const { result, stale, gone } = await recordPurges(() =>
        products.post({
          translations: translated(moved.name),
          status: "DRAFT",
          categoryId: category.id,
          ...ownStock([
            {
              prices: priced(1000),
              inventory: { quantity: 1 },
              attributeValueIds: [attribute.values[0]?.id ?? ""],
            },
          ]),
          images: [{ position: 0, file: image }],
        }),
      );
      expect(result.status).toBe(201);
      expect(stale).toEqual([`org:${org}:products`]);
      expect(gone).toEqual([`product:${moved.id}`]);
    });

    test("a rejected write purges nothing", async () => {
      const [product] = await createTestProducts(testDb, 1);
      expectDefined(product);
      const { result, stale, gone } = await recordPurges(() =>
        products({ id: product.id }).patch(
          {
            translations: {
              update: [{ locale: LOCALE, description: "stale version" }],
            },
          },
          { headers: { ...admin.headers, "x-version": product.version + 1 } },
        ),
      );
      expect(result.status).toBe(409);
      expect([...stale, ...gone]).toEqual([]);
    });

    test("a post refreshes the listings only", async () => {
      const { category, attribute } = await catalog();
      const { result, stale, gone } = await recordPurges(() =>
        products.post({
          translations: translated(`new product ${randomLowerString(8)}`),
          status: "DRAFT",
          categoryId: category.id,
          ...ownStock([
            {
              prices: priced(1000),
              inventory: { quantity: 1 },
              attributeValueIds: [attribute.values[0]?.id ?? ""],
            },
          ]),
          images: [{ position: 0, file: image }],
        }),
      );
      expect(result.status).toBe(201);
      expect(stale).toEqual([`org:${org}:products`]);
      expect(gone).toEqual([]);
    });

    test("a bulk status drops the pages", async () => {
      const variants = await Promise.all([
        createTestVariant(testDb),
        createTestVariant(testDb),
      ]);
      const ids = variants.map(({ productId }) => productId);
      const pages = ids.map((id) => `product:${id}`).sort();
      const status = await recordPurges(() =>
        products.bulk.patch({
          products: ids.map((id) => ({ id, version: 1, status: "ARCHIVED" })),
        }),
      );
      expect(status.result.status).toBe(200);
      expect(status.stale).toEqual([`org:${org}:products`]);
      expect(status.gone).toEqual(pages);
    });

    test("a pack's status refreshes the pages of the products it holds", async () => {
      const [a, b] = await Promise.all([
        createTestVariant(testDb),
        createTestVariant(testDb),
      ]);
      const pack = await postPack([{ variantId: a.id }, { variantId: b.id }]);
      const held = [a.productId, b.productId].map((id) => `product:${id}`);

      const single = await recordPurges(() =>
        products({ id: pack.id }).patch(
          { status: "PUBLISHED" },
          at(pack.version),
        ),
      );
      expect(single.result.status).toBe(200);
      expect(single.stale).toEqual(expect.arrayContaining(held));

      const bulk = await recordPurges(() =>
        products.bulk.patch({
          products: [
            { id: pack.id, version: pack.version + 1, status: "DRAFT" },
          ],
        }),
      );
      expect(bulk.result.status).toBe(200);
      expect(bulk.stale).toEqual(expect.arrayContaining(held));
    });

    test("a published pack refreshes the pages of the products it holds, from creation to deletion", async () => {
      const [a, b] = await Promise.all([
        createTestVariant(testDb),
        createTestVariant(testDb),
      ]);
      const held = [a.productId, b.productId].map((id) => `product:${id}`);
      const created = await recordPurges(() =>
        products.post({
          kind: "BUNDLE",
          translations: translated(`pack ${randomLowerString(8)}`),
          status: "PUBLISHED",
          images: [{ position: 0, file: image }],
          variants: [
            {
              prices: priced(1200),
              names: named("duo box"),
              slots: [
                { quantity: 1, options: [{ variantId: a.id }] },
                { quantity: 1, options: [{ variantId: b.id }] },
              ],
            },
          ],
        }),
      );
      expect(created.result.status).toBe(201);
      expect(created.stale).toEqual(expect.arrayContaining(held));
      const packId = created.result.data?.id;
      expectDefined(packId);

      const deleted = await recordPurges(() =>
        products({ id: packId }).delete(),
      );
      expect(deleted.result.status).toBe(200);
      expect(deleted.stale).toEqual(expect.arrayContaining(held));
      expect(deleted.gone).toEqual([`product:${packId}`]);
    });

    test("a pack offering a collection is refreshed as the collection and its products change", async () => {
      const [member, other] = await Promise.all([
        createTestVariant(testDb, { stock: 1 }),
        createTestVariant(testDb),
      ]);
      const { data: collection } = await collections.post({
        handle: `picks-${randomLowerString(8)}`,
        translations: named("picks"),
        productIds: [member.productId],
      });
      expectDefined(collection);
      const pack = await postPack(
        [{ collectionId: collection.id }],
        "PUBLISHED",
      );
      const page = `product:${pack.id}`;
      const offered = `collection:${collection.id}`;
      const joined = await recordPurges(() =>
        collections({ id: collection.id }).patch(
          { products: { add: [other.productId] } },
          at(collection.version),
        ),
      );
      expect(joined.result.status).toBe(200);
      expect(joined.stale).toEqual(expect.arrayContaining([offered, page]));

      const owner = await products({ id: member.productId }).get({
        query: { locale: LOCALE },
      });
      expectDefined(owner.data);
      const repriced = await recordPurges(() =>
        products({ id: member.productId }).patch(
          {
            variants: {
              update: [{ id: member.id, prices: { update: priced(999) } }],
            },
          },
          at(owner.data.version),
        ),
      );
      expect(repriced.result.status).toBe(200);
      expect(repriced.stale).toContain(page);

      const sold = await recordPurges(() =>
        inventories({ id: member.inventoryId }).patch({ count: 0 }),
      );
      expect(sold.result.status).toBe(200);
      expect(sold.stale).toContain(page);

      const held = await shop.products
        .slug({
          slug: owner.data.translations[LOCALE]?.slug ?? "",
        })
        .get({ query: { locale: LOCALE } });
      expect(held.data).toMatchObject({ bundles: [{ id: pack.id }] });
      const drafted = await recordPurges(() =>
        products({ id: pack.id }).patch({ status: "DRAFT" }, at(pack.version)),
      );
      expect(drafted.result.status).toBe(200);
      expect(drafted.stale).toContain(offered);
      const dropped = await recordPurges(() =>
        products({ id: pack.id }).delete(),
      );
      expect(dropped.result.status).toBe(200);
      expect(dropped.stale).toContain(offered);
    });

    test("a renamed stock refreshes the packs it packs", async () => {
      const component = await createTestVariant(testDb);
      const box = await createTestStock(testDb, { onHand: 5 });
      const pack = await postPack([
        { variantId: component.id },
        { inventoryId: box.id },
      ]);
      const renamed = await recordPurges(() =>
        inventories({ id: box.id }).patch({
          name: `box ${randomLowerString(8)}`,
        }),
      );
      expect(renamed.result.status).toBe(200);
      expect(renamed.stale).toContain(`product:${pack.id}`);

      const owner = await createTestVariant(testDb);
      const owned = await postPack([
        { variantId: component.id },
        { inventoryId: owner.inventoryId },
      ]);
      const { data: product } = await products({ id: owner.productId }).get({
        query: { locale: LOCALE },
      });
      expectDefined(product);
      const relabeled = await recordPurges(() =>
        products({ id: owner.productId }).patch(
          {
            inventories: {
              update: [
                { id: owner.inventoryId, name: `jar ${randomLowerString(8)}` },
              ],
            },
          },
          at(product.version),
        ),
      );
      expect(relabeled.result.status).toBe(200);
      expect(relabeled.stale).toContain(`product:${owned.id}`);
    });

    test("a delete drops the page", async () => {
      const [product] = await createTestProducts(testDb, 1);
      expectDefined(product);
      const { result, stale, gone } = await recordPurges(() =>
        products({ id: product.id }).delete(),
      );
      expect(result.status).toBe(200);
      expect(stale).toEqual([`org:${org}:products`]);
      expect(gone).toEqual([`product:${product.id}`]);
    });
  });

  describe("purges after a category write", () => {
    test("a post refreshes the category listings", async () => {
      const { result, stale, gone } = await recordPurges(() =>
        categories.post({
          translations: named(`new category ${randomLowerString(8)}`),
          file: image,
          attributes: [
            {
              translations: named("origin"),
              values: [{ translations: named("france") }],
            },
          ],
        }),
      );
      expect(result.status).toBe(201);
      expect(stale).toEqual([`org:${org}:categories`]);
      expect(gone).toEqual([]);
    });

    test("a rename also refreshes the product listings", async () => {
      const { category } = await catalog();
      const { result, stale } = await recordPurges(() =>
        categories({ id: category.id }).patch(
          {
            translations: {
              update: named(`renamed ${randomLowerString(8)}`),
            },
          },
          at(category.version),
        ),
      );
      expect(result.status).toBe(200);
      expect(stale).toEqual([
        `category:${category.id}`,
        `org:${org}:categories`,
        `org:${org}:products`,
      ]);
    });

    type Fixture = Awaited<ReturnType<typeof catalog>>;
    test.each<[string, (fixture: Fixture) => CategoryModel.patchBody]>([
      [
        "new attribute",
        () => ({
          attributes: {
            create: [
              {
                translations: named(`origin ${randomLowerString(6)}`),
                values: [{ translations: named("inde") }],
              },
            ],
          },
        }),
      ],
      [
        "renamed attribute",
        ({ attribute }) => ({
          attributes: {
            update: [
              {
                id: attribute.id,
                translations: { update: named("renamed") },
              },
            ],
          },
        }),
      ],
      [
        "new value",
        ({ attribute }) => ({
          values: {
            create: [
              {
                attributeId: attribute.id,
                translations: named(`value ${randomLowerString(8)}`),
              },
            ],
          },
        }),
      ],
      [
        "renamed value",
        ({ value }) => ({
          values: {
            update: [
              {
                id: value.id,
                translations: {
                  update: named(`value ${randomLowerString(8)}`),
                },
              },
            ],
          },
        }),
      ],
      ["deleted value", ({ value }) => ({ values: { delete: [value.id] } })],
    ])(
      "a %s refreshes what embeds the category and leaves the product listings alone",
      async (_, body) => {
        const fixture = await catalog();
        const { result, stale, gone } = await recordPurges(() =>
          categories({ id: fixture.category.id }).patch(
            body(fixture),
            at(fixture.category.version),
          ),
        );
        expect(result.status).toBe(200);
        expect(stale).toEqual([
          `category:${fixture.category.id}`,
          `org:${org}:categories`,
        ]);
        expect(gone).toEqual([]);
      },
    );

    test("a deleted attribute refreshes its category", async () => {
      const { category, attribute } = await catalog();
      const { result, stale, gone } = await recordPurges(() =>
        categories({ id: category.id }).patch(
          { attributes: { delete: [attribute.id] } },
          at(category.version),
        ),
      );
      expect(result.status).toBe(200);
      expect(stale).toEqual([
        `category:${category.id}`,
        `org:${org}:categories`,
      ]);
      expect(gone).toEqual([]);
    });

    test("a delete drops the category page", async () => {
      const { category } = await catalog();
      const { result, stale, gone } = await recordPurges(() =>
        categories({ id: category.id }).delete(),
      );
      expect(result.status).toBe(200);
      expect(stale).toEqual([`org:${org}:categories`]);
      expect(gone).toEqual([`category:${category.id}`]);
    });
  });

  test("every collection write refreshes the product listings, and an edit the packs offering it", async () => {
    const handle = `collection-${randomLowerString(8)}`;
    const created = await recordPurges(() =>
      collections.post({ handle, translations: named("collection") }),
    );
    expectDefined(created.result.data);
    const { id, version } = created.result.data;
    const patched = await recordPurges(() =>
      collections({ id }).patch(
        { translations: { update: named("renamed") } },
        { headers: { ...admin.headers, "x-version": version } },
      ),
    );
    const deleted = await recordPurges(() => collections({ id }).delete());
    expect(created.stale).toEqual([`org:${org}:products`]);
    for (const { stale } of [patched, deleted]) {
      expect(stale).toEqual(
        expect.arrayContaining([`collection:${id}`, `org:${org}:products`]),
      );
      expect(stale).toHaveLength(2);
    }
    for (const { gone } of [created, patched, deleted]) {
      expect(gone).toEqual([]);
    }
  });

  test("every write of an automatic discount refreshes the shops, a code's never does", async () => {
    const rule = {
      kind: "FREE_SHIPPING",
      appliesTo: "ORDER",
      amounts: [{ currency: "EUR", minSubtotal: 7000 }],
    } satisfies Omit<DiscountModel.postBody, "translations">;
    const writes = async (
      body: { automatic: true } | { codes: { code: string } },
    ) => {
      const created = await recordPurges(() =>
        discounts.post({ ...rule, ...body, translations: named("shipping") }),
      );
      expectDefined(created.result.data);
      const { id, version } = created.result.data;
      const patched = await recordPurges(() =>
        discounts({ id }).patch(
          {
            ...rule,
            storeIds: null,
            oncePerCustomer: false,
            active: false,
            startsAt: new Date(),
            endsAt: null,
          },
          at(version),
        ),
      );
      expect(patched.result.error).toBeNull();
      const deleted = await recordPurges(() => discounts({ id }).delete());
      return [created, patched, deleted].map(({ stale }) => stale);
    };
    const page = [`org:${org}:discounts`];
    expect(await writes({ automatic: true })).toEqual([page, page, page]);
    expect(
      await writes({ codes: { code: randomLowerString(10).toUpperCase() } }),
    ).toEqual([[], [], []]);
  });

  test("disabling a language drops its pages", async () => {
    const code = "yi";
    await testDb.db
      .insert(localeTable)
      .values({ code, searchConfig: "simple" })
      .onConflictDoNothing();
    const { result, stale, gone } = await recordPurges(() =>
      locales({ code }).patch({ enabled: false }),
    );
    expect(result.status).toBe(200);
    expect(stale).not.toContain(`org:${org}:locale:${code}`);
    expect(gone).toEqual([`org:${org}:locale:${code}`]);

    const removed = await recordPurges(() => locales({ code }).delete());
    expect(removed.result.status).toBe(200);
    expect(removed.stale).toEqual([]);
    expect(removed.gone).toEqual([`org:${org}:locale:${code}`]);
  });

  describe("purges after a stock move", () => {
    const buy = async (variantId: string) =>
      await (
        await createShopper(testDb)
      ).order({
        items: [{ variantId, quantity: 1 }],
        delivery,
        locale: LOCALE,
      });

    test("a checkout that leaves every public state as it was purges nothing", async () => {
      const variant = await createTestVariant(testDb);
      const { result, stale } = await recordPurges(() => buy(variant.id));
      expect(result.status).toBe(201);
      expect(stale).toEqual([]);
    });

    test("a checkout selling the last unit refreshes the listings and its page", async () => {
      const variant = await createTestVariant(testDb, { stock: 1 });
      const { result, stale } = await recordPurges(() => buy(variant.id));
      expect(result.status).toBe(201);
      expect(stale).toEqual([
        `org:${org}:products`,
        `product:${variant.productId}`,
      ]);
    });

    test("a refused checkout purges nothing", async () => {
      const variant = await createTestVariant(testDb, { stock: 0 });
      const { result, stale } = await recordPurges(() => buy(variant.id));
      expect(result.status).toBe(409);
      expect(stale).toEqual([]);
    });

    test("a cancelled checkout of the last unit refreshes them once", async () => {
      const variant = await createTestVariant(testDb, { stock: 1 });
      const { data: bought } = await buy(variant.id);
      expectDefined(bought);
      const { order } = bought;
      const [first, again] = [
        await recordPurges(() => expireOrder(order)),
        await recordPurges(() => expireOrder(order)),
      ];
      expect(first.stale).toEqual([
        `org:${org}:products`,
        `product:${variant.productId}`,
      ]);
      expect(again.stale).toEqual([]);
    });
  });
});

afterAll(() => expectNoDrift(testDb));
