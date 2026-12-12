import { afterAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";

import { priced, priceOf, testDb } from "../setup";
import {
  createSessionCookie,
  createSetupProduct,
  createTestCategory,
  createTestProducts,
  expectDefined,
  expectNoDrift,
  expectSingle,
  file,
  inLocale,
  inventoryOf,
  LOCALE,
  mockUtapi,
  ownStock,
  randomLowerString,
  translated,
} from "../utils/helper";

await mockUtapi();
const api = treaty(productsRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});
const setupProduct = createSetupProduct(testDb, api);

describe.concurrent("PATCH /products/:id - Integration Tests", () => {
  const filePath1 = `${import.meta.dir}/../public/cumin.webp`;
  const filePath2 = `${import.meta.dir}/../public/curcuma.jpg`;

  describe("PATCH /products - Business Logic Validations", () => {
    it("should return an error if the product ID does not exist", async () => {
      const { status, error } = await api
        .products({ id: crypto.randomUUID() })
        .patch(
          {
            translations: {
              update: [
                {
                  locale: LOCALE,
                  name: "non existent product",
                  description: "this product does not exist",
                },
              ],
            },
            status: "DRAFT" as const,
          },
          { headers: { "x-version": 1 } },
        );

      expect(status).toBe(404);
      expectDefined(error);
    });

    it.each<[string, ProductModel.patchBody]>([
      ["an empty body", {}],
      [
        "empty operations",
        { translations: {}, inventories: {}, images: {}, variants: {} },
      ],
      [
        "empty lists",
        {
          translations: { create: [], update: [], delete: [] },
          inventories: { create: [], update: [], delete: [], release: [] },
          images: { create: [], update: [], delete: [] },
          variants: { create: [], update: [], delete: [] },
        },
      ],
    ])("should change nothing with %s", async (_, body) => {
      const [product] = await createTestProducts(testDb, 1);
      expectDefined(product);
      const route = api.products({ id: product.id });
      const before = await route.get({ query: { locale: LOCALE } });
      expectDefined(before.data);
      const { data, status } = await route.patch(body, {
        headers: { "x-version": product.version },
      });
      expect(status).toBe(200);
      expect(data).toMatchObject({
        id: product.id,
        version: product.version,
        updatedAt: before.data.updatedAt,
      });
    });

    it("should accept empty lists next to a new image", async () => {
      const { product } = await setupProduct({
        attributeCount: 1,
        attributeValueCount: 1,
        variants: [
          {
            prices: priced(1000),
            inventory: { quantity: 10 },
            attributeValueIds: [],
          },
        ],
        imagesCreate: [{ position: 0, file: file(filePath1) }],
      });
      const { data, status } = await api.products({ id: product.id }).patch(
        {
          translations: { create: [], update: [], delete: [] },
          inventories: { create: [], update: [], delete: [], release: [] },
          images: {
            create: [{ position: 1, file: file(filePath2) }],
            update: [],
            delete: [],
          },
          variants: { create: [], update: [], delete: [] },
        },
        { headers: { "x-version": product.version } },
      );
      expect(status).toBe(200);
      expect(data).toMatchObject({ version: product.version + 1 });
      expect(data?.images).toHaveLength(2);
    });

    it("should name what a malformed operation gets wrong", async () => {
      const id = crypto.randomUUID();
      const cases: [ProductModel.patchBody, string, string][] = [
        [
          { variants: { upsert: [] } as never },
          "/variants/upsert",
          "There is no field upsert in /variants: send only the fields this route documents.",
        ],
        [
          { variants: { update: [{ id }] } },
          "/variants/update/0",
          "Send id with at least one of prices, sku, attributeValueIds, stock, bundleOnly.",
        ],
        [
          { variants: { update: [{ id, name: "renamed" } as never] } },
          "/variants/update/0/name",
          "There is no field name in /variants/update/0: send only the fields this route documents.",
        ],
        [
          {
            variants: {
              update: [{ id, prices: { update: priced(100) } }],
              delete: [id],
            },
          },
          "/variants",
          `Variant ${id} is sent more than once across update and delete: send it once.`,
        ],
        [
          { inventories: { delete: [id], release: [id] } },
          "/inventories",
          `Stock ${id} is sent more than once across update, delete and release: send it once.`,
        ],
        [
          { images: { delete: [id, id] } },
          "/images",
          `Image ${id} is sent more than once across update and delete: send it once.`,
        ],
        [
          { name: "renamed" } as never,
          "/name",
          "There is no field name in the body: send only the fields this route documents.",
        ],
        [
          {
            variants: {
              create: [
                {
                  names: [{ locale: "en", name: "box" }],
                  prices: priced(100),
                  slots: [{ options: [{ inventoryId: "nope" }], quantity: 1 }],
                },
              ],
            },
          } as never,
          "/variants/create/0/slots/0/options/0/inventoryId",
          'must match format "uuid"',
        ],
        [
          {
            variants: {
              create: [
                {
                  attributeValueIds: [],
                  prices: priced(100),
                  stock: [{ quantityPerUnit: 1, ref: "" }],
                },
              ],
            },
          } as never,
          "/variants/create/0/stock/0/ref",
          "must not have fewer than 1 characters",
        ],
      ];
      for (const [body, property, detail] of cases) {
        // biome-ignore lint/performance/noAwaitInLoops: each case is one request
        const { error } = await api
          .products({ id })
          .patch(body, { headers: { "x-version": 1 } });
        expect(error).toMatchObject({
          status: 422,
          value: { property, detail },
        });
      }
    });

    it("should list every unresolved reference of one patch", async () => {
      const [product] = await createTestProducts(testDb, 1);
      expectDefined(product);
      const missing = crypto.randomUUID();
      const route = api.products({ id: product.id });
      const { error } = await route.patch(
        {
          translations: {
            create: [{ locale: "nl", name: "nieuw", description: "nieuw" }],
            update: [{ locale: "en", name: "missing" }],
          },
          categoryId: missing,
          collections: { add: [missing] },
          inventories: { delete: [missing] },
          images: { delete: [missing] },
          variants: { delete: [missing] },
        },
        { headers: { "x-version": product.version } },
      );
      expect(error).toMatchObject({
        status: 422,
        value: {
          code: "PATCH_REJECTED",
          detail:
            "Nothing was saved: the request has 7 problems. Fix each one listed in details.problems, then send it again.",
        },
      });
      const rejected =
        error?.status === 422 && error.value.code === "PATCH_REJECTED"
          ? error.value.details.problems
          : [];
      expect(rejected).toEqual(
        expect.arrayContaining(
          [
            ["translations", "TRANSLATION_NOT_FOUND", { locales: ["en"] }],
            [
              "translations",
              "TRANSLATION_LOCALE_NOT_FOUND",
              { locales: ["nl"] },
            ],
            ["categoryId", "PRODUCT_CATEGORY_NOT_FOUND", { ids: [missing] }],
            ["collections", "PRODUCT_COLLECTION_NOT_FOUND", { ids: [missing] }],
            ["inventories", "PRODUCT_STOCK_NOT_FOUND", { ids: [missing] }],
            ["images", "PRODUCT_IMAGE_NOT_FOUND", { ids: [missing] }],
            [
              "variants",
              "PRODUCT_VARIANT_NOT_FOUND",
              {
                ids: [missing],
                detail: `This product has no variant ${missing} to update or delete. Use variant ids from get_product.`,
              },
            ],
          ].map(([field, code, rest]) =>
            expect.objectContaining({ field, code, ...(rest as object) }),
          ),
        ),
      );
      expect(
        (await route.get({ query: { locale: LOCALE } })).data,
      ).toMatchObject({ version: product.version });
    });

    it("should return an error update name conflict with an existing product", async () => {
      const category = await createTestCategory({ testDb, attributeCount: 1 });
      expectDefined(category);

      const testId = randomLowerString(8);
      const productName = `test product ${testId}`;

      const { data: product1 } = await api.products.post({
        translations: translated(
          productName,
          "First product for name conflict test",
        ),
        categoryId: category.id,
        status: "DRAFT",
        ...ownStock([
          {
            prices: priced(1099),
            sku: "first product variant",
            inventory: { quantity: 10 },
            attributeValueIds: [],
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });

      const testId2 = randomLowerString(8);
      const productName2 = `test product ${testId2}`;

      const { data: product2 } = await api.products.post({
        translations: translated(
          productName2,
          "Second product for name conflict test",
        ),
        categoryId: category.id,
        status: "DRAFT",
        ...ownStock([
          {
            prices: priced(1199),
            sku: "second product variant",
            inventory: { quantity: 11 },
            attributeValueIds: [],
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });

      expectDefined(product1);
      expectDefined(product2);

      const { status, error } = await api.products({ id: product1.id }).patch(
        {
          translations: {
            update: [
              { locale: LOCALE, name: inLocale(product2.translations).name },
            ],
          },
          status: "DRAFT",
        },
        { headers: { "x-version": product1.version } },
      );

      expect(status).toBe(409);
      expectDefined(error);
    });

    it("should reject deleting all variants", async () => {
      const { product, category } = await setupProduct({
        attributeCount: 2,
        attributeValueCount: 2,
        variants: [
          {
            prices: priced(1000),
            inventory: { quantity: 10 },
            attributeValueIds: [],
          },
        ],
        imagesCreate: [{ position: 0, file: file(filePath1) }],
      });

      // Add a second variant with different attribute values
      const { data: patchedData } = await api
        .products({ id: product.id })
        .patch(
          {
            variants: {
              update: [
                {
                  id: product.variants[0]?.id as string,
                  attributeValueIds: [
                    category.attributes[0]?.values[1]?.id as string,
                  ],
                },
              ],
              create: [
                {
                  prices: priced(1500),
                  stock: null,
                  attributeValueIds: [
                    category.attributes[0]?.values[0]?.id as string,
                  ],
                },
              ],
            },
          },
          { headers: { "x-version": product.version } },
        );
      expectDefined(patchedData);

      const allVariantIds = patchedData.variants.map((v) => v.id);

      const { error } = await api.products({ id: product.id }).patch(
        {
          variants: { delete: allVariantIds },
        },
        { headers: { "x-version": patchedData.version } },
      );

      expectDefined(error);
      expect(error.status).toBe(400);
      expect(error.value).toMatchObject({
        code: "VARIANTS_VALIDATION_FAILED",
        detail: expect.any(String),
        details: {
          subErrors: expect.arrayContaining([
            expect.objectContaining({
              code: "VARIANT_COUNT_OUT_OF_RANGE",
            }),
          ]),
        },
      });
    });

    it("should reject a new variant that uses other attributes than the existing ones", async () => {
      const { product, category } = await setupProduct({
        attributeCount: 2,
        attributeValueCount: 2,
        variants: [
          {
            prices: priced(1000),
            inventory: { quantity: 10 },
            attributeValueIds: [],
          },
        ],
        imagesCreate: [{ position: 0, file: file(filePath1) }],
      });
      const [weight, origin] = category.attributes;
      expectDefined(weight?.values[0]);
      expectDefined(weight.values[1]);
      expectDefined(origin?.values[0]);

      const { error } = await api.products({ id: product.id }).patch(
        {
          variants: {
            update: [
              {
                id: product.variants[0]?.id as string,
                attributeValueIds: [weight.values[0].id],
              },
            ],
            create: [
              {
                prices: priced(1500),
                stock: null,
                attributeValueIds: [weight.values[1].id, origin.values[0].id],
              },
            ],
          },
        },
        { headers: { "x-version": product.version } },
      );

      expectDefined(error);
      expect(error.status).toBe(400);
      expect(error.value).toMatchObject({
        code: "VARIANTS_VALIDATION_FAILED",
        details: {
          subErrors: [
            expect.objectContaining({ code: "VARIANT_ATTRIBUTES_MISMATCH" }),
          ],
        },
      });
    });

    it("should reject renaming a product to the reserved name new", async () => {
      const { product } = await setupProduct({
        attributeCount: 1,
        attributeValueCount: 1,
        variants: [
          {
            prices: priced(100),
            inventory: { quantity: 1 },
            attributeValueIds: [],
          },
        ],
        imagesCreate: [{ position: 0, file: file(filePath1) }],
      });

      const { error, status } = await api
        .products({ id: product.id })
        .patch(
          { translations: { update: [{ locale: LOCALE, name: "new" }] } },
          { headers: { "x-version": product.version } },
        );

      expect(status).toBe(422);
      expect(error).toMatchObject({
        value: {
          detail: expect.stringContaining("cannot be named new"),
          property: "/translations/update/0/name",
        },
      });
    });

    it("should reject wrong version (optimistic locking)", async () => {
      const { product } = await setupProduct({
        attributeCount: 2,
        attributeValueCount: 2,
        variants: [
          {
            prices: priced(1000),
            sku: "VERSION-TEST",
            inventory: { quantity: 10 },
            attributeValueIds: [],
          },
        ],
        imagesCreate: [{ position: 0, file: file(filePath1) }],
      });

      const { error } = await api.products({ id: product.id }).patch(
        {
          translations: {
            update: [{ locale: LOCALE, name: "should fail version check" }],
          },
        },
        { headers: { "x-version": 999 } },
      );

      expect(error).toMatchObject({
        status: 409,
        value: {
          code: "VERSION_CONFLICT",
          version: product.version,
          detail: `Sent version 999, but the product is at version ${product.version}: someone changed it. Read it again, then resend it with version ${product.version}.`,
        },
      });
    });

    it("should let only one of two concurrent patches on the same version succeed", async () => {
      const [product] = await createTestProducts(testDb, 1);
      expectDefined(product);
      const { version } = product;

      const results = await Promise.all(
        ["first", "second"].map((description) =>
          api
            .products({ id: product.id })
            .patch(
              { translations: { update: [{ locale: LOCALE, description }] } },
              { headers: { "x-version": product.version } },
            ),
        ),
      );

      expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
      expect(results.find(({ status }) => status === 409)?.error).toMatchObject(
        { value: { code: "VERSION_CONFLICT" } },
      );
      const winner = results.find(({ status }) => status === 200)?.data;
      expect(winner).toMatchObject({ version: version + 1 });
    });
  });

  describe("PATCH /products - Complex Scenarios", () => {
    it("should return an error if an attribute coming from another category is set for create", async () => {
      const spicesCategory = await createTestCategory({
        testDb,
        attributeCount: 2,
      });
      const herbsCategory = await createTestCategory({
        testDb,
        attributeCount: 2,
      });
      expectDefined(spicesCategory);
      expectDefined(herbsCategory);

      const spicesAttributes = spicesCategory.attributes;
      const herbsAttributes = herbsCategory.attributes;

      expect(spicesAttributes.length).toBeGreaterThanOrEqual(1);
      expect(herbsAttributes.length).toBeGreaterThanOrEqual(1);

      const { data: createdProduct, status: createStatus } =
        await api.products.post({
          translations: translated(
            "product to test attribute error",
            "Testing attribute validation",
          ),
          categoryId: spicesCategory.id,
          status: "DRAFT",
          ...ownStock([
            {
              prices: priced(1000),
              sku: "ATTR-ERR-TEST",
              inventory: { quantity: 10 },
              attributeValueIds: [spicesAttributes[0]?.values[0]?.id as string],
            },
          ]),
          images: [{ position: 0, file: file(filePath1) }],
        });

      expect(createStatus).toBe(201);
      expectDefined(createdProduct);

      const { error } = await api.products({ id: createdProduct.id }).patch(
        {
          variants: {
            create: [
              {
                prices: priced(1500),
                sku: "INVALID-VARIANT",
                stock: null,
                attributeValueIds: [
                  herbsAttributes[0]?.values[0]?.id as string,
                ],
              },
            ],
          },
        },
        { headers: { "x-version": createdProduct.version } },
      );

      expectDefined(error);
      expect(error.status).toBe(400);
      expect(error.value).toMatchObject({
        code: "VARIANTS_VALIDATION_FAILED",
        detail: expect.any(String),
        details: {
          subErrors: expect.arrayContaining([
            expect.objectContaining({
              code: "ATTRIBUTE_VALUE_NOT_IN_CATEGORY",
            }),
          ]),
        },
      });
    });

    it("should return an error if an attribute coming from another category is set for update", async () => {
      const spicesCategory = await createTestCategory({
        testDb,
        attributeCount: 2,
      });
      const herbsCategory = await createTestCategory({
        testDb,
        attributeCount: 2,
      });
      expectDefined(spicesCategory);
      expectDefined(herbsCategory);

      const spicesAttributes = spicesCategory.attributes;
      const herbsAttributes = herbsCategory.attributes;

      const { data: createdProduct, status: createStatus } =
        await api.products.post({
          translations: translated(
            "product to test update attribute error",
            "Testing attribute validation on update",
          ),
          categoryId: spicesCategory.id,
          status: "DRAFT",
          ...ownStock([
            {
              prices: priced(1000),
              sku: "ATTR-UPD-TEST",
              inventory: { quantity: 10 },
              attributeValueIds: [spicesAttributes[0]?.values[0]?.id as string],
            },
          ]),
          images: [{ position: 0, file: file(filePath1) }],
        });

      expect(createStatus).toBe(201);
      expectDefined(createdProduct);

      const existingVariantId = createdProduct.variants[0]?.id;
      expectDefined(existingVariantId);

      const { error } = await api.products({ id: createdProduct.id }).patch(
        {
          variants: {
            update: [
              {
                id: existingVariantId,
                attributeValueIds: [
                  herbsAttributes[0]?.values[0]?.id as string,
                ],
              },
            ],
          },
        },
        { headers: { "x-version": createdProduct.version } },
      );

      expectDefined(error);
      expect(error.status).toBe(400);
      expect(error.value).toMatchObject({
        code: "VARIANTS_VALIDATION_FAILED",
        detail: expect.any(String),
        details: {
          subErrors: expect.arrayContaining([
            expect.objectContaining({
              code: "ATTRIBUTE_VALUE_NOT_IN_CATEGORY",
            }),
          ]),
        },
      });
    });

    it("should reject a category change that leaves variants with the same attribute values", async () => {
      const spicesCategory = await createTestCategory({
        testDb,
        attributeCount: 1,
        attributeValueCount: 2,
      });
      const herbsCategory = await createTestCategory({
        testDb,
        attributeCount: 1,
      });
      expectDefined(spicesCategory);
      expectDefined(herbsCategory);
      const values = spicesCategory.attributes[0]?.values ?? [];

      const { data: createdProduct } = await api.products.post({
        translations: translated(
          "product for duplicate category change test",
          "Two variants that would both lose their values",
        ),
        categoryId: spicesCategory.id,
        status: "DRAFT",
        ...ownStock(
          values.map(({ id }) => ({
            prices: priced(1000),
            inventory: { quantity: 5 },
            attributeValueIds: [id],
          })),
        ),
        images: [{ position: 0, file: file(filePath1) }],
      });
      expectDefined(createdProduct);

      const { error } = await api
        .products({ id: createdProduct.id })
        .patch(
          { categoryId: herbsCategory.id },
          { headers: { "x-version": createdProduct.version } },
        );
      expect(error).toMatchObject({
        status: 400,
        value: {
          code: "VARIANTS_VALIDATION_FAILED",
          details: {
            subErrors: [
              {
                code: "DUPLICATE_VARIANT_COMBINATION",
                message: expect.stringContaining("a category change clears"),
              },
            ],
          },
        },
      });
      expect(
        (
          await api
            .products({ id: createdProduct.id })
            .get({ query: { locale: LOCALE } })
        ).data,
      ).toEqual(createdProduct);
    });

    it("should change category and give each variant values of the new category in one request", async () => {
      const spicesCategory = await createTestCategory({
        testDb,
        attributeCount: 1,
        attributeValueCount: 2,
      });
      const herbsCategory = await createTestCategory({
        testDb,
        attributeCount: 1,
        attributeValueCount: 2,
      });
      expectDefined(spicesCategory);
      expectDefined(herbsCategory);
      const herbValues = herbsCategory.attributes[0]?.values ?? [];

      const { data: createdProduct } = await api.products.post({
        translations: translated(
          "product for category change with reassigned values",
          "Two variants moved to another category",
        ),
        categoryId: spicesCategory.id,
        status: "DRAFT",
        ...ownStock(
          (spicesCategory.attributes[0]?.values ?? []).map(({ id }) => ({
            prices: priced(1000),
            inventory: { quantity: 5 },
            attributeValueIds: [id],
          })),
        ),
        images: [{ position: 0, file: file(filePath1) }],
      });
      expectDefined(createdProduct);

      const { data, status } = await api
        .products({ id: createdProduct.id })
        .patch(
          {
            categoryId: herbsCategory.id,
            variants: {
              update: createdProduct.variants.map(({ id }, i) => ({
                id,
                attributeValueIds: [herbValues[i]?.id as string],
              })),
            },
          },
          { headers: { "x-version": createdProduct.version } },
        );

      expect(status).toBe(200);
      expectSingle(data);
      expect(data.categoryId).toBe(herbsCategory.id);
      expect(
        data.variants.map(({ attributeValues }) =>
          attributeValues.map(({ id }) => id),
        ),
      ).toEqual(expect.arrayContaining(herbValues.map(({ id }) => [id])));
      expect(
        (
          await api
            .products({ id: createdProduct.id })
            .get({ query: { locale: LOCALE } })
        ).data,
      ).toEqual(data);
    });

    it("should change category successfully with atomic variant replacement", async () => {
      const spicesCategory = await createTestCategory({
        testDb,
        attributeCount: 2,
      });
      const herbsCategory = await createTestCategory({
        testDb,
        attributeCount: 2,
      });
      expectDefined(spicesCategory);
      expectDefined(herbsCategory);

      const spicesAttributes = spicesCategory.attributes;
      const herbsAttributes = herbsCategory.attributes;

      const { data: createdProduct, status: createStatus } =
        await api.products.post({
          translations: translated(
            "product for category change atomic",
            "Testing atomic category change",
          ),
          categoryId: spicesCategory.id,
          status: "DRAFT",
          ...ownStock([
            {
              prices: priced(1000),
              sku: "CAT-ATOMIC-1",
              inventory: { quantity: 10 },
              attributeValueIds: [spicesAttributes[0]?.values[0]?.id as string],
            },
          ]),
          images: [{ position: 0, file: file(filePath1) }],
        });

      expect(createStatus).toBe(201);
      expectSingle(createdProduct);

      const existingVariantId = createdProduct.variants[0]?.id;
      expectDefined(existingVariantId);

      const { data, status } = await api
        .products({ id: createdProduct.id })
        .patch(
          {
            categoryId: herbsCategory.id,
            inventories: {
              delete: createdProduct.inventories.map(({ id }) => id),
            },
            variants: {
              delete: [existingVariantId],
              create: [
                {
                  prices: priced(1500),
                  sku: "CAT-ATOMIC-NEW",
                  stock: null,
                  attributeValueIds: [
                    herbsAttributes[0]?.values[0]?.id as string,
                  ],
                },
              ],
            },
          },
          { headers: { "x-version": createdProduct.version } },
        );

      expect(status).toBe(200);
      expectDefined(data);
      expectDefined(data);
      expect(data.categoryId).toBe(herbsCategory.id);
      expect(data.variants.length).toBe(1);
      expect(data.variants[0]?.sku).toBe("CAT-ATOMIC-NEW");
    });
  });

  describe("PATCH /products - Variant Attribute Validations", () => {
    it("should reject duplicate attribute values in variant update", async () => {
      const { product, category } = await setupProduct({
        attributeCount: 2,
        attributeValueCount: 2,
        variants: [
          {
            prices: priced(1000),
            sku: "DUP-ATTR-TEST",
            inventory: { quantity: 10 },
            attributeValueIds: [],
          },
        ],
        imagesCreate: [{ position: 0, file: file(filePath1) }],
      });

      const firstAttrValues = category.attributes[0]?.values;
      expectDefined(firstAttrValues);
      expect(firstAttrValues.length).toBeGreaterThanOrEqual(2);

      const valueId1 = firstAttrValues[0]?.id as string;
      const valueId2 = firstAttrValues[1]?.id as string;

      const variantId = product.variants[0]?.id;
      expectDefined(variantId);

      const { error } = await api.products({ id: product.id }).patch(
        {
          variants: {
            update: [
              { id: variantId, attributeValueIds: [valueId1, valueId2] },
            ],
          },
        },
        { headers: { "x-version": product.version } },
      );

      expectDefined(error);
      expect(error.status).toBe(400);
      expect(error.value).toMatchObject({
        code: "VARIANTS_VALIDATION_FAILED",
        detail: expect.any(String),
        details: {
          subErrors: expect.arrayContaining([
            expect.objectContaining({
              code: "ATTRIBUTE_VALUED_TWICE",
              message: expect.stringContaining(`variant ${variantId}:`),
            }),
          ]),
        },
      });
    });
  });

  describe("PATCH /products - Success Scenarios", () => {
    it("should update the product successfully", async () => {
      const { product } = await setupProduct({
        attributeCount: 2,
        attributeValueCount: 3,
        variants: [
          {
            prices: priced(1000),
            sku: "UPDATE-TEST-1",
            inventory: { quantity: 50 },
            attributeValueIds: [],
          },
        ],
        imagesCreate: [{ position: 0, file: file(filePath1) }],
      });

      const [variantToUpdate] = product.variants;
      expectDefined(variantToUpdate);

      const { data, status } = await api.products({ id: product.id }).patch(
        {
          translations: {
            update: [
              {
                locale: LOCALE,
                name: "updated spice",
                description: "an updated description",
              },
            ],
          },
          status: "DRAFT",
          inventories: {
            update: [
              { id: inventoryOf(product, variantToUpdate).id, adjust: 474 },
            ],
          },
          variants: {
            update: [
              { id: variantToUpdate.id, prices: { update: priced(1299) } },
            ],
          },
        },
        { headers: { "x-version": product.version } },
      );

      expect(status).toBe(200);
      expectSingle(data);
      expect(inLocale(data.translations)).toMatchObject({
        name: "updated spice",
        description: "an updated description",
      });
      expect(data.status).toBe("DRAFT");
      expect(data.variants.length).toBeGreaterThanOrEqual(1);

      const updatedVariant = data.variants.find(
        (v) => v.id === variantToUpdate.id,
      );
      expectDefined(updatedVariant);
      expect(priceOf(updatedVariant)).toBe(1299);
      expect(updatedVariant.available).toBe(524);
      expect(inventoryOf(data, updatedVariant).quantity).toBe(524);
    });

    it("should update product with new images", async () => {
      const { product } = await setupProduct({
        attributeCount: 1,
        attributeValueCount: 2,
        variants: [
          {
            prices: priced(1000),
            sku: "IMG-UPDATE-TEST",
            inventory: { quantity: 10 },
            attributeValueIds: [],
          },
        ],
        imagesCreate: [{ position: 0, file: file(filePath1) }],
      });

      const initialImageCount = product.images.length;

      const { data, status } = await api.products({ id: product.id }).patch(
        {
          images: {
            create: [
              { position: 1, file: file(filePath1) },
              { position: 2, file: file(filePath2) },
            ],
          },
        },
        { headers: { "x-version": product.version } },
      );

      expect(status).toBe(200);
      expectDefined(data);
      expectDefined(data);
      expect(data.images.length).toBe(initialImageCount + 2);
    });

    it("should delete thumbnail image with an explicit replacement", async () => {
      const { product } = await setupProduct({
        attributeCount: 2,
        attributeValueCount: 2,
        variants: [
          {
            prices: priced(1000),
            sku: "ASG-IMG-TEST",
            inventory: { quantity: 10 },
            attributeValueIds: [],
          },
        ],
        imagesCreate: [
          { position: 0, file: file(filePath1) },
          { position: 1, file: file(filePath2) },
        ],
      });

      const [cover, replacement] = product.images;
      expectDefined(cover);
      expectDefined(replacement);

      const { data, status } = await api.products({ id: product.id }).patch(
        {
          images: {
            delete: [cover.id],
            update: [{ id: replacement.id, position: 0 }],
          },
        },
        { headers: { "x-version": product.version } },
      );
      expect(status).toBe(200);
      expectDefined(data);
      expect(data.images).toMatchObject([{ id: replacement.id, position: 0 }]);
    });

    it("should create new variants successfully", async () => {
      const { product, category } = await setupProduct({
        attributeCount: 4,
        attributeValueCount: 2,
        variants: [
          {
            prices: priced(1000),
            sku: "ADD-VAR-TEST",
            inventory: { quantity: 10 },
            attributeValueIds: [],
          },
        ],
        imagesCreate: [{ position: 0, file: file(filePath1) }],
      });

      const initialVariantCount = product.variants.length;

      const { data, status } = await api.products({ id: product.id }).patch(
        {
          variants: {
            update: [
              {
                id: product.variants[0]?.id as string,
                attributeValueIds: [
                  category.attributes[2]?.values[1]?.id as string,
                  category.attributes[3]?.values[1]?.id as string,
                ],
              },
            ],
            create: [
              {
                prices: priced(1500),
                sku: "NEW-VARIANT-1",
                stock: null,
                attributeValueIds: [
                  category.attributes[2]?.values[0]?.id as string,
                  category.attributes[3]?.values[0]?.id as string,
                ],
              },
              {
                prices: priced(20),
                sku: "NEW-VARIANT-2",
                stock: null,
                attributeValueIds: [
                  category.attributes[2]?.values[0]?.id as string,
                  category.attributes[3]?.values[1]?.id as string,
                ],
              },
            ],
          },
        },
        { headers: { "x-version": product.version } },
      );

      expect(status).toBe(200);
      expectDefined(data);
      expectDefined(data);
      expect(data.variants.length).toBe(initialVariantCount + 2);
    });

    it("should delete variants successfully", async () => {
      const { product, category } = await setupProduct({
        attributeCount: 2,
        attributeValueCount: 2,
        variants: [
          {
            prices: priced(1000),
            inventory: { quantity: 10 },
            attributeValueIds: [],
          },
        ],
        imagesCreate: [{ position: 0, file: file(filePath1) }],
      });

      // Add a second variant with different attribute values
      const { data: patchedData } = await api
        .products({ id: product.id })
        .patch(
          {
            variants: {
              update: [
                {
                  id: product.variants[0]?.id as string,
                  attributeValueIds: [
                    category.attributes[0]?.values[1]?.id as string,
                  ],
                },
              ],
              create: [
                {
                  prices: priced(1500),
                  stock: null,
                  attributeValueIds: [
                    category.attributes[0]?.values[0]?.id as string,
                  ],
                },
              ],
            },
          },
          { headers: { "x-version": product.version } },
        );
      expectSingle(patchedData);

      const allVariantIds = patchedData.variants.map((v) => v.id);
      const variantToDelete = allVariantIds[0] as string;

      const { data, status } = await api.products({ id: product.id }).patch(
        {
          variants: { delete: [variantToDelete] },
          inventories: {
            delete: patchedData.variants
              .filter(({ id }) => id === variantToDelete)
              .flatMap(({ stock }) => stock ?? [])
              .map(({ inventoryId }) => inventoryId),
          },
        },
        { headers: { "x-version": patchedData.version } },
      );

      expect(status).toBe(200);
      expectDefined(data);
    });

    it("should replace image file with update + file", async () => {
      const { product } = await setupProduct({
        attributeCount: 2,
        attributeValueCount: 2,
        variants: [
          {
            prices: priced(1000),
            sku: "FILE-REP-TEST",
            inventory: { quantity: 10 },
            attributeValueIds: [],
          },
        ],
        imagesCreate: [{ position: 0, file: file(filePath1) }],
      });

      const [existingImage] = product.images;
      expectDefined(existingImage);

      const { data, status } = await api.products({ id: product.id }).patch(
        {
          images: {
            update: [{ id: existingImage.id, file: file(filePath1) }],
          },
        },
        { headers: { "x-version": product.version } },
      );

      expect(status).toBe(200);
      expectDefined(data);
    });

    it("should return proper category name on early exit (no changes)", async () => {
      const { product, category } = await setupProduct({
        attributeCount: 2,
        attributeValueCount: 2,
        variants: [
          {
            prices: priced(1000),
            sku: "EARLY-EXIT-001",
            inventory: { quantity: 50 },
            attributeValueIds: [],
          },
        ],
        imagesCreate: [{ position: 0, file: file(filePath1) }],
      });

      const { data: patched, status: patchStatus } = await api
        .products({ id: product.id })
        .patch(
          {
            translations: {
              update: [
                {
                  locale: LOCALE,
                  name: inLocale(product.translations).name,
                  description: inLocale(product.translations).description,
                },
              ],
            },
          },
          { headers: { "x-version": product.version } },
        );

      expect(patchStatus).toBe(200);
      expectDefined(patched);
      expectDefined(patched.category);
      expect(patched.category).toHaveProperty("id");
      expect(patched.category).toHaveProperty("name");
      expect(inLocale(patched.category.name)).toBe(category.name);
    });
  });
});

afterAll(() => expectNoDrift(testDb));
