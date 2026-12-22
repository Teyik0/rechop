import { afterAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { MAX_BULK_PRODUCTS } from "@rechop/server/modules/products/model";
import { eq, inArray } from "drizzle-orm";

import {
  attributeValueTable,
  categoryTable,
  commentTable,
  imageDeletionTable,
  productTable,
  userTable,
} from "../../drizzle/schema";
import { inList, priced, testDb } from "../setup";
import {
  createSessionCookie,
  createSetupProduct,
  createTestCategory,
  createTestProducts,
  expectDefined,
  expectNoDrift,
  expectSingle,
  expireCdnCopies,
  file,
  inLocale,
  LOCALE,
  mockUtapi,
  ownStock,
  randomLowerString,
  runBlocked,
  translated,
  waitFor,
} from "../utils/helper";

const { uploadFiles, deleteFiles } = await mockUtapi();
const api = treaty(productsRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});
const setupProduct = createSetupProduct(testDb, api);
const filePath = `${import.meta.dir}/../public/cumin.webp`;

/** A DRAFT product in a category of 2 attributes × 2 values, with the given variants. */
const setup = async (variantCount = 1) => {
  const { product, category } = await setupProduct({
    attributeCount: 2,
    attributeValueCount: 2,
    variants: [
      {
        prices: priced(1000),
        inventory: { quantity: 1 },
        attributeValueIds: [],
      },
    ],
    imagesCreate: [
      { position: 0, file: file(filePath) },
      { position: 1, file: file(filePath) },
    ],
  });
  const values = category.attributes[0]?.values.map(({ id }) => id) ?? [];
  const [variant] = product.variants;
  expectDefined(variant);
  const extra = values.slice(1, variantCount);
  const { data } = await api.products({ id: product.id }).patch(
    {
      variants: {
        update: [{ id: variant.id, attributeValueIds: values.slice(0, 1) }],
        ...(extra.length && {
          create: extra.map((valueId) => ({
            prices: priced(2000),
            stock: null,
            attributeValueIds: [valueId],
          })),
        }),
      },
    },
    { headers: { "x-version": product.version } },
  );
  expectDefined(data);
  return { product: data, category, values };
};

const imageKeys = (image: {
  keyThumb: string;
  keyMedium: string;
  keyLarge: string;
}) => [image.keyThumb, image.keyMedium, image.keyLarge];

const queued = (keys: string[]) =>
  testDb.db.$count(
    imageDeletionTable,
    inArray(imageDeletionTable.fileKey, keys),
  );

describe.concurrent("products", () => {
  it("returns the same object from post, patch, getById and getBySlug", async () => {
    const { product, category } = await setup();
    const { data: posted } = await api.products.post({
      translations: translated(`same shape ${randomLowerString()}`, "shape"),
      status: "DRAFT",
      categoryId: category.id,
      ...ownStock([
        {
          prices: priced(1),
          inventory: { quantity: 0 },
          attributeValueIds: [],
        },
      ]),
      images: [{ position: 0, file: file(filePath) }],
    });
    expectSingle(posted);
    const [byId, bySlug, postedById] = await Promise.all([
      api.products({ id: product.id }).get({ query: { locale: LOCALE } }),
      api.products
        .slug({ slug: inLocale(product.translations).slug })
        .get({ query: { locale: LOCALE } }),
      api.products({ id: posted.id }).get({ query: { locale: LOCALE } }),
    ]);
    expect(byId.data).toEqual(product);
    expect(bySlug.data).toEqual(product);
    expect(postedById.data).toEqual(posted);
    expect(posted.category.attributes).toHaveLength(2);
  });

  it("rejects a duplicate name without uploading", async () => {
    const { product, category } = await setup();
    const { error } = await api.products.post({
      translations: translated(
        inLocale(product.translations).name,
        "duplicate",
      ),
      status: "DRAFT",
      categoryId: category.id,
      ...ownStock([
        {
          prices: priced(1),
          inventory: { quantity: 0 },
          attributeValueIds: [],
        },
      ]),
      images: [{ position: 0, file: file(filePath) }],
    });
    expect(error).toMatchObject({
      status: 409,
      value: { code: "PRODUCT_NAME_ALREADY_EXISTS" },
    });
    const uploaded = uploadFiles.mock.calls
      .flatMap(([files]) => files as unknown as File[])
      .map(({ name }) => name);
    expect(
      uploaded.filter((name) =>
        name.startsWith(
          inLocale(product.translations).name.replaceAll(" ", "-"),
        ),
      ),
    ).toHaveLength(6); // the 2 images of setup()
  });

  it("reports a name conflict raised by the database and rolls back", async () => {
    const [{ product }, { product: other }] = await Promise.all([
      setup(),
      setup(),
    ]);
    const { error } = await api.products({ id: product.id }).patch(
      {
        translations: {
          update: [{ locale: LOCALE, name: inLocale(other.translations).name }],
        },
      },
      { headers: { "x-version": product.version } },
    );
    expect(error).toMatchObject({
      status: 409,
      value: { code: "PRODUCT_NAME_ALREADY_EXISTS" },
    });
    expect(
      (
        await api
          .products({ id: product.id })
          .get({ query: { locale: LOCALE } })
      ).data,
    ).toEqual(product);
  });

  it("rolls back everything on a SKU conflict and leaves the uploads to the cleanup", async () => {
    const { product, category, values } = await setup();
    const sku = crypto.randomUUID();
    const variant = { prices: priced(1), sku };
    const { data: owner } = await api.products.post({
      translations: translated(`sku owner ${randomLowerString()}`, "owner"),
      status: "DRAFT",
      categoryId: category.id,
      ...ownStock([
        { ...variant, inventory: { quantity: 0 }, attributeValueIds: [] },
      ]),
      images: [{ position: 0, file: file(filePath) }],
    });
    expectDefined(owner);

    const name = `sku conflict ${randomLowerString()}`;
    const { error } = await api.products({ id: product.id }).patch(
      {
        translations: { update: [{ locale: LOCALE, name }] },
        variants: {
          create: [
            { ...variant, stock: null, attributeValueIds: values.slice(1, 2) },
          ],
        },
        images: { create: [{ position: 2, file: file(filePath) }] },
      },
      { headers: { "x-version": product.version } },
    );
    expect(error).toMatchObject({
      status: 409,
      value: { code: "VARIANT_SKU_ALREADY_EXISTS" },
    });
    expect(
      (
        await api
          .products({ id: product.id })
          .get({ query: { locale: LOCALE } })
      ).data,
    ).toEqual(product);
    const uploaded = uploadFiles.mock.calls
      .flatMap(([files]) => files as unknown as (File & { customId: string })[])
      .filter((upload) => upload.name.startsWith(name.replaceAll(" ", "-")))
      .map(({ customId }) => customId);
    expect(uploaded).toHaveLength(3);
    expect(await queued(uploaded)).toBe(3);
  });

  it("claims the uploads of a committed product", async () => {
    const { product } = await setup();
    const keys = product.images.flatMap(imageKeys);
    expect(keys).toHaveLength(6);
    expect(await queued(keys)).toBe(0);
  });

  it("deletes the files of replaced and deleted images", async () => {
    const { product } = await setup();
    const [first, second] = product.images;
    expectDefined(first);
    expectDefined(second);
    const { data } = await api.products({ id: product.id }).patch(
      {
        images: {
          update: [{ id: first.id, file: file(filePath) }],
          delete: [second.id],
        },
      },
      { headers: { "x-version": product.version } },
    );
    expectDefined(data);
    expect(data.images).toMatchObject([{ id: first.id, position: 0 }]);
    expect(data.images[0]?.keyLarge).not.toBe(first.keyLarge);

    const keys = [first, second].flatMap(imageKeys);
    await expireCdnCopies(testDb, keys);
    await waitFor(async () => {
      await api.products({ id: Bun.randomUUIDv7() }).delete();
      expect(await queued(keys)).toBe(0);
    });
    expect(
      deleteFiles.mock.calls
        .flat(2)
        .filter((key) => keys.includes(key as string))
        .sort(),
    ).toEqual(keys.sort());
    expect(await queued(data.images.flatMap(imageKeys))).toBe(0);
  });

  it("deletes the files of a deleted product once", async () => {
    const { product } = await setup();
    const keys = product.images.flatMap(imageKeys);
    const results = await Promise.all(
      [1, 2].map(() => api.products({ id: product.id }).delete()),
    );
    expect(results.map(({ status }) => status).sort()).toEqual([200, 404]);
    await expireCdnCopies(testDb, keys);
    await waitFor(async () => {
      await api.products({ id: Bun.randomUUIDv7() }).delete();
      expect(await queued(keys)).toBe(0);
    });
    expect(
      deleteFiles.mock.calls
        .flat(2)
        .filter((key) => keys.includes(key as string))
        .sort(),
    ).toEqual(keys.sort());
  });

  it("refuses to delete a product with comments and keeps its images", async () => {
    const { product } = await setup();
    const userId = randomLowerString(16);
    await testDb.db
      .insert(userTable)
      .values({ id: userId, name: userId, email: `${userId}@test.dev` });
    await testDb.db.insert(commentTable).values({
      id: Bun.randomUUIDv7(),
      text: "avis",
      productId: product.id,
      userId,
    });
    const { error } = await api.products({ id: product.id }).delete();
    expect(error).toMatchObject({
      status: 409,
      value: { code: "PRODUCT_HAS_COMMENTS" },
    });
    expect(
      (
        await api
          .products({ id: product.id })
          .get({ query: { locale: LOCALE } })
      ).data,
    ).toEqual(product);
    expect(await queued(product.images.flatMap(imageKeys))).toBe(0);
  });

  it("rejects variants of another product, and repeated variants", async () => {
    const [{ product }, { product: other }] = await Promise.all([
      setup(),
      setup(),
    ]);
    const own = product.variants[0]?.id as string;
    const foreign = other.variants[0]?.id as string;
    const patch = (variants: ProductModel.variantOperations) =>
      api
        .products({ id: product.id })
        .patch({ variants }, { headers: { "x-version": product.version } });
    const [foreignUpdate, foreignDelete, updatedAndDeleted, updatedTwice] =
      await Promise.all([
        patch({ update: [{ id: foreign, prices: { update: priced(1) } }] }),
        patch({ delete: [foreign] }),
        patch({
          update: [{ id: own, prices: { update: priced(1) } }],
          delete: [own],
        }),
        patch({
          update: [
            { id: own, prices: { update: priced(1) } },
            { id: own, prices: { update: priced(2) } },
          ],
        }),
      ]);
    for (const { error } of [foreignUpdate, foreignDelete]) {
      expect(error).toMatchObject({
        status: 422,
        value: {
          code: "PATCH_REJECTED",
          details: {
            problems: [
              {
                field: "variants",
                code: "PRODUCT_VARIANT_NOT_FOUND",
                ids: [foreign],
                detail: `This product has no variant ${foreign} to update or delete. Use variant ids from get_product.`,
              },
            ],
          },
        },
      });
    }
    for (const { error } of [updatedAndDeleted, updatedTwice]) {
      expect(error).toMatchObject({
        status: 422,
        value: { type: "validation", property: "/variants" },
      });
    }
    expect(
      (await api.products({ id: other.id }).get({ query: { locale: LOCALE } }))
        .data,
    ).toEqual(other);
  });

  it("detects a combination duplicated with a variant whose values are not updated", async () => {
    const { product, values } = await setup();
    const [variant] = product.variants;
    expectDefined(variant);
    const { error } = await api.products({ id: product.id }).patch(
      {
        variants: {
          update: [{ id: variant.id, prices: { update: priced(5) } }],
          create: [
            {
              prices: priced(5),
              stock: null,
              attributeValueIds: values.slice(0, 1),
            },
          ],
        },
      },
      { headers: { "x-version": product.version } },
    );
    expect(error).toMatchObject({
      status: 400,
      value: {
        code: "VARIANTS_VALIDATION_FAILED",
        details: { subErrors: [{ code: "DUPLICATE_VARIANT_COMBINATION" }] },
      },
    });
  });

  it("swaps attribute values between two variants", async () => {
    const { product, values } = await setup(2);
    const [first, second] = product.variants;
    expectDefined(first);
    expectDefined(second);
    const { data } = await api.products({ id: product.id }).patch(
      {
        variants: {
          update: [
            { id: first.id, attributeValueIds: values.slice(1, 2) },
            { id: second.id, attributeValueIds: values.slice(0, 1) },
          ],
        },
      },
      { headers: { "x-version": product.version } },
    );
    expect(data?.variants).toMatchObject([
      { id: first.id, attributeValues: [{ id: values[1] }] },
      { id: second.id, attributeValues: [{ id: values[0] }] },
    ]);
  });

  it("reuses the SKU of a variant deleted in the same request", async () => {
    const { product, values } = await setup();
    const [variant] = product.variants;
    expectDefined(variant);
    const sku = crypto.randomUUID();
    const { data: withSku } = await api
      .products({ id: product.id })
      .patch(
        { variants: { update: [{ id: variant.id, sku }] } },
        { headers: { "x-version": product.version } },
      );
    expectSingle(withSku);
    const { data } = await api.products({ id: product.id }).patch(
      {
        inventories: { delete: withSku.inventories.map(({ id }) => id) },
        variants: {
          delete: [variant.id],
          create: [
            {
              prices: priced(1),
              sku,
              stock: null,
              attributeValueIds: values.slice(1, 2),
            },
          ],
        },
      },
      { headers: { "x-version": withSku.version } },
    );
    expect(data?.variants).toMatchObject([
      {
        sku,
        prices: inList(1),
        stock: null,
        available: null,
      },
    ]);
  });

  it("keeps only the values given for the new category", async () => {
    const { product } = await setup(2);
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 3,
    });
    const [first, second] = product.variants;
    const [valueId, otherId] =
      category.attributes[0]?.values.map(({ id }) => id) ?? [];
    expectDefined(first);
    expectDefined(second);
    expectDefined(valueId);
    expectDefined(otherId);
    const { data } = await api.products({ id: product.id }).patch(
      {
        categoryId: category.id,
        variants: {
          update: [
            { id: first.id, attributeValueIds: [valueId] },
            { id: second.id, attributeValueIds: [otherId] },
          ],
        },
      },
      { headers: { "x-version": product.version } },
    );
    expect(data).toMatchObject({
      status: "DRAFT",
      category: { id: category.id },
      variants: [
        { id: first.id, attributeValues: [{ id: valueId }] },
        { id: second.id, attributeValues: [{ id: otherId }] },
      ],
    });
  });

  it("rejects a category change that leaves some variants without values", async () => {
    const { product } = await setup(2);
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 3,
    });
    const [first] = product.variants;
    const valueId = category.attributes[0]?.values[0]?.id;
    expectDefined(first);
    expectDefined(valueId);
    const { error } = await api.products({ id: product.id }).patch(
      {
        categoryId: category.id,
        variants: { update: [{ id: first.id, attributeValueIds: [valueId] }] },
      },
      { headers: { "x-version": product.version } },
    );
    expect(error).toMatchObject({
      status: 400,
      value: {
        details: {
          subErrors: [
            expect.objectContaining({ code: "VARIANT_ATTRIBUTES_MISMATCH" }),
          ],
        },
      },
    });
    expect(
      (
        await api
          .products({ id: product.id })
          .get({ query: { locale: LOCALE } })
      ).data,
    ).toEqual(product);
  });

  it("rejects an unpublishable product instead of drafting it", async () => {
    const [{ product, category, values }, target] = await Promise.all([
      setup(),
      createTestCategory({ testDb }),
    ]);
    const [variant] = product.variants;
    expectDefined(variant);
    const free = { id: variant.id, prices: { update: priced(0) } };
    const name = `unpublishable ${randomLowerString()}`;
    const headers = { "x-version": product.version };
    const results = await Promise.all([
      api.products.post({
        translations: translated(name, "free"),
        status: "PUBLISHED",
        categoryId: category.id,
        ...ownStock([
          {
            prices: priced(0),
            inventory: { quantity: 0 },
            attributeValueIds: values.slice(0, 1),
          },
        ]),
        images: [{ position: 0, file: file(filePath) }],
      }),
      api
        .products({ id: product.id })
        .patch(
          { status: "PUBLISHED", variants: { update: [free] } },
          { headers },
        ),
      api.products({ id: product.id }).patch(
        {
          status: "PUBLISHED",
          categoryId: target.id,
          variants: { update: [{ ...free, attributeValueIds: [] }] },
        },
        { headers },
      ),
    ]);
    for (const { error } of results) {
      expect(error).toMatchObject({
        status: 400,
        value: { code: "PUBLISH_PRICE_REQUIRED" },
      });
    }
    expect(
      (
        await api
          .products({ id: product.id })
          .get({ query: { locale: LOCALE } })
      ).data,
    ).toEqual(product);
    expect(
      await testDb.db.query.product.findFirst({
        where: { translations: { name } },
      }),
    ).toBeUndefined();
  });

  it("protects a published product from its own variant changes", async () => {
    const { product } = await setup();
    const [variant] = product.variants;
    expectDefined(variant);
    const { data: published } = await api
      .products({ id: product.id })
      .patch(
        { status: "PUBLISHED" },
        { headers: { "x-version": product.version } },
      );
    expect(published?.status).toBe("PUBLISHED");
    const { error } = await api.products({ id: product.id }).patch(
      {
        variants: {
          update: [{ id: variant.id, prices: { update: priced(0) } }],
        },
      },
      { headers: { "x-version": product.version + 1 } },
    );
    expect(error).toMatchObject({
      status: 400,
      value: { code: "PUBLISH_PRICE_REQUIRED" },
    });
  });

  it("keeps the status on a category change", async () => {
    const { product } = await setup();
    const { data: archived } = await api
      .products({ id: product.id })
      .patch(
        { status: "ARCHIVED" },
        { headers: { "x-version": product.version } },
      );
    expectDefined(archived);
    const target = await createTestCategory({ testDb, attributeCount: 1 });
    const { data } = await api
      .products({ id: product.id })
      .patch(
        { categoryId: target.id },
        { headers: { "x-version": archived.version } },
      );
    expect(data).toMatchObject({
      status: "ARCHIVED",
      variants: [{ attributeValues: [] }],
    });
  });

  it("rejects an empty description", async () => {
    const { product } = await setup();
    const { status } = await api
      .products({ id: product.id })
      .patch(
        { translations: { update: [{ locale: LOCALE, description: "" }] } },
        { headers: { "x-version": product.version } },
      );
    expect(status).toBe(422);
  });

  it("lists PRODUCT_CATEGORY_NOT_FOUND for a missing category", async () => {
    const { product } = await setup();
    const categoryId = Bun.randomUUIDv7();
    const { error } = await api
      .products({ id: product.id })
      .patch({ categoryId }, { headers: { "x-version": product.version } });
    expect(error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            {
              field: "categoryId",
              code: "PRODUCT_CATEGORY_NOT_FOUND",
              ids: [categoryId],
            },
          ],
        },
      },
    });
  });

  it("returns VERSION_CONFLICT when the product changes during the request", async () => {
    const { product } = await setup();
    const { error } = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select()
          .from(productTable)
          .where(eq(productTable.id, product.id))
          .for("update"),
      () =>
        api.products({ id: product.id }).patch(
          {
            translations: {
              update: [{ locale: LOCALE, description: "stale" }],
            },
            images: { create: [{ position: 2, file: file(filePath) }] },
          },
          { headers: { "x-version": product.version } },
        ),
      (tx) =>
        tx
          .update(productTable)
          .set({ version: product.version + 1 })
          .where(eq(productTable.id, product.id)),
    );
    expect(error).toMatchObject({
      status: 409,
      value: { code: "VERSION_CONFLICT" },
    });
    const { data } = await api
      .products({ id: product.id })
      .get({ query: { locale: LOCALE } });
    expect(data).toMatchObject({ translations: product.translations });
    expect(data?.images).toEqual(product.images);
  });

  it("returns PRODUCT_CATEGORY_NOT_FOUND when the new category is deleted during the request", async () => {
    const { product } = await setup();
    const target = await createTestCategory({ testDb });
    const { error } = await runBlocked(
      testDb,
      (tx) => tx.delete(categoryTable).where(eq(categoryTable.id, target.id)),
      () =>
        api
          .products({ id: product.id })
          .patch(
            { categoryId: target.id },
            { headers: { "x-version": product.version } },
          ),
      async () => undefined,
    );
    expect(error).toMatchObject({
      status: 422,
      value: { code: "PRODUCT_CATEGORY_NOT_FOUND", field: "categoryId" },
    });
    const { data } = await api
      .products({ id: product.id })
      .get({ query: { locale: LOCALE } });
    expect(data).toEqual(product);
    await expectNoDrift(testDb);
  });

  it("returns VARIANT_ATTRIBUTE_VALUE_NOT_FOUND when a linked value is deleted during the request", async () => {
    const { product, category, values } = await setup();
    const [variant] = product.variants;
    const deletedValue = category.attributes[1]?.values[0];
    expectDefined(variant);
    expectDefined(deletedValue);
    const { error } = await runBlocked(
      testDb,
      (tx) =>
        tx
          .delete(attributeValueTable)
          .where(eq(attributeValueTable.id, deletedValue.id)),
      () =>
        api.products({ id: product.id }).patch(
          {
            variants: {
              update: [
                {
                  id: variant.id,
                  attributeValueIds: [...values.slice(0, 1), deletedValue.id],
                },
              ],
            },
          },
          { headers: { "x-version": product.version } },
        ),
      async () => undefined,
    );
    expect(error).toMatchObject({
      status: 422,
      value: { code: "VARIANT_ATTRIBUTE_VALUE_NOT_FOUND", field: "variants" },
    });
    const { data } = await api
      .products({ id: product.id })
      .get({ query: { locale: LOCALE } });
    expect(data).toMatchObject({
      version: product.version,
      variants: product.variants,
    });
    await expectNoDrift(testDb);
  });
});

describe.concurrent("products bulk", () => {
  it("lists every product it cannot update and saves nothing", async () => {
    const [product, stale] = await createTestProducts(testDb, 2);
    expectDefined(product);
    expectDefined(stale);
    const absent = Bun.randomUUIDv7();
    const { error } = await api.products.bulk.patch({
      products: [
        { id: product.id, version: product.version, status: "ARCHIVED" },
        { id: absent, version: 1, status: "ARCHIVED" },
        { id: stale.id, version: stale.version + 4, status: "ARCHIVED" },
      ],
    });
    expect(error).toMatchObject({
      status: 422,
      value: {
        code: "BULK_PRODUCTS_REJECTED",
        details: {
          products: [
            { id: absent, code: "PRODUCT_NOT_FOUND" },
            {
              id: stale.id,
              name: stale.name,
              code: "VERSION_CONFLICT",
              version: stale.version,
            },
          ],
        },
      },
    });
    const { data } = await api
      .products({ id: product.id })
      .get({ query: { locale: LOCALE } });
    expect(data).toMatchObject({
      status: product.status,
      version: product.version,
    });
  });

  it("rejects repeated ids, empty changes and oversized batches", async () => {
    const [product] = await createTestProducts(testDb, 1);
    expectDefined(product);
    const change = {
      id: product.id,
      version: product.version,
      status: "ARCHIVED" as const,
    };
    const [repeated, empty, oversized] = await Promise.all([
      api.products.bulk.patch({ products: [change, change] }),
      api.products.bulk.patch({
        products: [{ id: product.id, version: product.version }],
      }),
      api.products.bulk.patch({
        products: Array.from({ length: MAX_BULK_PRODUCTS + 1 }, () => ({
          ...change,
          id: Bun.randomUUIDv7(),
        })),
      }),
    ]);
    expect(repeated.status).toBe(422);
    expect(empty.status).toBe(422);
    expect(oversized.status).toBe(422);
  });

  it("publishes nothing when one product cannot be published", async () => {
    const { product } = await setup();
    const [free] = await createTestProducts(testDb, 1, "DRAFT");
    expectDefined(free);
    const { error } = await api.products.bulk.patch({
      products: [
        { id: product.id, version: product.version, status: "PUBLISHED" },
        { id: free.id, version: free.version, status: "PUBLISHED" },
      ],
    });
    expect(error).toMatchObject({
      status: 422,
      value: {
        code: "BULK_PRODUCTS_REJECTED",
        details: {
          products: [
            { id: free.id, name: free.name, code: "PUBLISH_PRICE_REQUIRED" },
          ],
        },
      },
    });
    const { data } = await api
      .products({ id: product.id })
      .get({ query: { locale: LOCALE } });
    expect(data).toEqual(product);
  });

  it("returns the new versions and makes the old ones stale", async () => {
    const { product } = await setup();
    const { data } = await api.products.bulk.patch({
      products: [
        { id: product.id, version: product.version, status: "ARCHIVED" },
      ],
    });
    expect(data).toEqual({
      count: 1,
      products: [{ id: product.id, version: product.version + 1 }],
    });
    const { error } = await api
      .products({ id: product.id })
      .patch(
        { status: "DRAFT" },
        { headers: { "x-version": product.version } },
      );
    expect(error).toMatchObject({
      status: 409,
      value: { code: "VERSION_CONFLICT" },
    });
  });
});

afterAll(() => expectNoDrift(testDb));
