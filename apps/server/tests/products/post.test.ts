import { afterAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { collectionRouter } from "@rechop/server/modules/collections";
import { MAX_PRICE } from "@rechop/server/modules/price-lists/constants";
import { productsRouter } from "@rechop/server/modules/products";

import { inList, priced, testDb } from "../setup";
import type { OwnStockVariant } from "../utils/helper";
import {
  createSessionCookie,
  createTestCategory,
  expectDefined,
  expectNoDrift,
  expectSingle,
  file,
  inLocale,
  LOCALE,
  mockUtapi,
  named,
  ownStock,
  randomLowerString,
  translated,
} from "../utils/helper";

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const api = treaty(productsRouter, { headers });
const collectionsApi = treaty(collectionRouter, { headers });

describe.concurrent("POST /products - Integration Tests", () => {
  const filePath1 = `${import.meta.dir}/../public/cumin.webp`;
  const filePath2 = `${import.meta.dir}/../public/curcuma.jpg`;

  describe("POST /products - Business Logic Validations", () => {
    it("should create a new product successfully", async () => {
      const category = await createTestCategory({ testDb, attributeCount: 1 });
      expectDefined(category.attributes[0]);
      expectDefined(category.attributes[0].values[0]);

      const testId = randomLowerString(8);
      const productName = `test product ${testId}`;

      const { data, status } = await api.products.post({
        translations: translated(productName, "Test product description"),
        status: "PUBLISHED",
        categoryId: category.id,
        ...ownStock([
          {
            prices: priced(1099),
            sku: `sku${testId}one`,
            inventory: { quantity: 100 },
            attributeValueIds: [category.attributes[0].values[0].id],
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });

      expect(status).toBe(201);
      expectDefined(data);
      expect(inLocale(data.translations)).toMatchObject({
        name: productName,
        description: "Test product description",
      });
      expect(data.categoryId).toBe(category.id);
      expect(data.status).toBe("PUBLISHED");
      expect(data.variants).toHaveLength(1);
      expect(data.images).toHaveLength(1);
      expect(data.images[0]?.position).toBe(0);
    });

    it.each([
      ["a single product", "SINGLE"],
      ["a pack", "BUNDLE"],
    ] as const)(
      "asks for a variant on %s sent without any",
      async (_, kind) => {
        const category = await createTestCategory({ testDb });
        const { error } = await api.products.post({
          kind,
          translations: translated(
            `no variant ${randomLowerString(8)}`,
            "A product sent without variants.",
          ),
          status: "DRAFT",
          ...(kind === "SINGLE" ? { categoryId: category.id } : {}),
          images: [{ position: 0, file: file(filePath1) }],
          variants: [],
        } as never);
        expect(error).toMatchObject({
          status: 422,
          value: { property: "/variants", detail: "Add 1 to 100 variants." },
        });
      },
    );

    it("asks for 1 to 10 images, the first being the cover", async () => {
      const category = await createTestCategory({ testDb });
      const { error } = await api.products.post({
        translations: translated(
          `no image ${randomLowerString(8)}`,
          "A product sent without images.",
        ),
        status: "DRAFT",
        categoryId: category.id,
        images: [],
        variants: [{ prices: priced(500), attributeValueIds: [], stock: null }],
      });
      expect(error).toMatchObject({
        status: 422,
        value: {
          property: "/images",
          detail: "Add 1 to 10 images: the first is the cover.",
        },
      });
    });

    it("should create product with accented lowercase name", async () => {
      const category = await createTestCategory({ testDb, attributeCount: 1 });
      expectDefined(category.attributes[0]);

      const testId = randomLowerString(8);

      const { data, status } = await api.products.post({
        translations: translated(
          "épices spéciales",
          "Product with accented characters",
        ),
        status: "PUBLISHED",
        categoryId: category.id,
        ...ownStock([
          {
            prices: priced(1099),
            sku: `sku${testId}one`,
            inventory: { quantity: 100 },
            attributeValueIds: [],
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });

      expect(status).toBe(201);
      expectDefined(data);
      expect(inLocale(data.translations)).toMatchObject({
        name: "épices spéciales",
        slug: "épices-spéciales",
      });
    });

    it("should return an error if the product name already exists", async () => {
      const category = await createTestCategory({ testDb, attributeCount: 1 });
      expectDefined(category.attributes[0]);

      const testId = randomLowerString(8);
      const duplicateName = `duplicate name test ${testId}`;

      // First create a product
      const { data: firstProduct, status: firstStatus } =
        await api.products.post({
          translations: translated(
            duplicateName,
            "First product for duplicate test",
          ),
          categoryId: category.id,
          status: "PUBLISHED",
          ...ownStock([
            {
              prices: priced(1099),
              sku: `first${testId}`,
              inventory: { quantity: 100 },
              attributeValueIds: [],
            },
          ]),
          images: [{ position: 0, file: file(filePath1) }],
        });

      expect(firstStatus).toBe(201);
      expectDefined(firstProduct);

      // Now try to create another with the same name
      const { error, status } = await api.products.post({
        translations: translated(duplicateName, "Duplicate product name"),
        categoryId: category.id,
        status: "PUBLISHED",
        ...ownStock([
          {
            prices: priced(1099),
            sku: `second${testId}`,
            inventory: { quantity: 100 },
            attributeValueIds: [],
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });

      expect(status).toBe(409);
      expectDefined(error);
    });

    it("should reject the reserved name new", async () => {
      const category = await createTestCategory({ testDb, attributeCount: 0 });

      const { error, status } = await api.products.post({
        translations: translated(
          "new",
          "A product whose slug would shadow the create page",
        ),
        categoryId: category.id,
        status: "DRAFT",
        ...ownStock([
          {
            prices: priced(100),
            inventory: { quantity: 1 },
            attributeValueIds: [],
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });

      expect(status).toBe(422);
      expect(error).toMatchObject({
        value: { detail: expect.stringContaining("cannot be named new") },
      });
    });

    it("should reject an empty inventories list", async () => {
      const category = await createTestCategory({ testDb, attributeCount: 0 });
      const { error } = await api.products.post({
        translations: translated(
          `no stock ${randomLowerString(8)}`,
          "declares an empty list of stocks to create",
        ),
        categoryId: category.id,
        status: "DRAFT",
        inventories: [],
        variants: [{ prices: priced(100), attributeValueIds: [], stock: null }],
        images: [{ position: 0, file: file(filePath1) }],
      });
      expect(error).toMatchObject({
        status: 422,
        value: { property: "/inventories" },
      });
    });

    it("should reject a price above what one payment can hold", async () => {
      const category = await createTestCategory({ testDb, attributeCount: 0 });
      const { status } = await api.products.post({
        translations: translated(
          `too dear ${randomLowerString(8)}`,
          "priced above a single Stripe payment",
        ),
        categoryId: category.id,
        status: "DRAFT",
        ...ownStock([
          {
            prices: priced(MAX_PRICE + 1),
            inventory: { quantity: 1 },
            attributeValueIds: [],
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });
      expect(status).toBe(422);
    });

    it("should create a product in its collections, the same object as getById", async () => {
      const category = await createTestCategory({ testDb, attributeCount: 0 });
      const collection = await collectionsApi.collections.post({
        handle: `test-${randomLowerString(10)}`,
        translations: named("Created with product"),
      });
      expectDefined(collection.data);

      const { data, status } = await api.products.post({
        translations: translated(
          `collected product ${randomLowerString(8)}`,
          "A product created inside a collection",
        ),
        categoryId: category.id,
        status: "DRAFT",
        ...ownStock([
          {
            prices: priced(100),
            inventory: { quantity: 1 },
            attributeValueIds: [],
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
        collectionIds: [collection.data.id],
      });

      expect(status).toBe(201);
      expectDefined(data);
      expect(data.collectionIds).toEqual([collection.data.id]);
      expect(
        (await api.products({ id: data.id }).get({ query: { locale: LOCALE } }))
          .data,
      ).toEqual(data);
      expect(
        (await collectionsApi.collections({ id: collection.data.id }).get())
          .data,
      ).toMatchObject({
        productIds: [data.id],
        version: collection.data.version + 1,
      });
    });

    it("should create nothing when a collection does not exist", async () => {
      const category = await createTestCategory({ testDb, attributeCount: 0 });
      const name = `orphan product ${randomLowerString(8)}`;

      const { error, status } = await api.products.post({
        translations: translated(
          name,
          "A product pointing at a missing collection",
        ),
        categoryId: category.id,
        status: "DRAFT",
        ...ownStock([
          {
            prices: priced(100),
            inventory: { quantity: 1 },
            attributeValueIds: [],
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
        collectionIds: ["00000000-0000-4000-8000-000000000000"],
      });

      expect(status).toBe(422);
      expect(error).toMatchObject({
        value: {
          code: "PRODUCT_COLLECTION_NOT_FOUND",
          field: "collectionIds",
          ids: ["00000000-0000-4000-8000-000000000000"],
        },
      });
      expect(
        (await api.products.get({ query: { locale: LOCALE, name } })).data
          ?.length ?? 0,
      ).toBe(0);
    });

    it("should validate category exists", async () => {
      const nonExistentCategoryId = "00000000-0000-0000-0000-000000000000";
      const testId = randomLowerString(8);

      const { error, status } = await api.products.post({
        translations: translated(
          `invalid category product ${testId}`,
          "Product with non-existent category",
        ),
        categoryId: nonExistentCategoryId,
        status: "PUBLISHED",
        ...ownStock([
          {
            prices: priced(899),
            sku: `invalid${testId}`,
            inventory: { quantity: 20 },
            attributeValueIds: [],
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });

      expect(status).toBe(422);
      expect(error?.value).toMatchObject({
        code: "PRODUCT_CATEGORY_NOT_FOUND",
        field: "categoryId",
        ids: [nonExistentCategoryId],
      });
    });

    it("should create multiple variants successfully", async () => {
      const category = await createTestCategory({ testDb, attributeCount: 3 });
      expectDefined(category.attributes[0]);

      const [firstAttribute, secondAttribute] = category.attributes;
      expect(category.attributes.length).toBeGreaterThanOrEqual(2);

      const { data, status } = await api.products.post({
        translations: translated(
          "multi variant product",
          "Product with multiple variants",
        ),
        categoryId: category.id,
        status: "PUBLISHED",
        ...ownStock([
          {
            prices: priced(599),
            sku: "MULTI-VAR-001",
            inventory: { quantity: 50 },
            attributeValueIds: [
              firstAttribute?.values[0]?.id as string,
              secondAttribute?.values[0]?.id as string,
            ],
          },
          {
            prices: priced(999),
            sku: "MULTI-VAR-002",
            inventory: { quantity: 30 },
            attributeValueIds: [
              firstAttribute?.values[1]?.id as string,
              secondAttribute?.values[0]?.id as string,
            ],
          },
          {
            prices: priced(1499),
            sku: "MULTI-VAR-003",
            inventory: { quantity: 20 },
            attributeValueIds: [
              firstAttribute?.values[0]?.id as string,
              secondAttribute?.values[1]?.id as string,
            ],
          },
        ]),
        images: [
          { position: 0, file: file(filePath1) },
          { position: 1, file: file(filePath2) },
        ],
      });

      expect(status).toBe(201);
      expectDefined(data);
      expect(data.variants.length).toBe(3);
      expect(data.variants[0]?.prices).toEqual(inList(599));
      expect(data.variants[1]?.prices).toEqual(inList(999));
      expect(data.variants[2]?.prices).toEqual(inList(1499));
    });
  });

  describe("POST /products - Complex Scenarios", () => {
    it("should succeed with single variant + attributes + PUBLISHED", async () => {
      const category = await createTestCategory({ testDb, attributeCount: 2 });
      expectDefined(category.attributes[0]);
      expectDefined(category.attributes[0].values[0]);
      expectDefined(category.attributes[1]);
      expectDefined(category.attributes[1].values[1]);

      const testId = randomLowerString(8);
      const productName = `test product ${testId}`;

      const { data, status } = await api.products.post({
        translations: translated(productName, "Test product description"),
        status: "PUBLISHED",
        categoryId: category.id,
        ...ownStock([
          {
            prices: priced(1999),
            inventory: { quantity: 0 },
            sku: `sku${testId}one`,
            attributeValueIds: [
              category.attributes[0].values[0].id,
              category.attributes[1].values[1].id,
            ],
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });

      expect(status).toBe(201);
      expectSingle(data);
      expect(data.status).toBe("PUBLISHED");
      expect(data.variants).toHaveLength(1);
      expectDefined(data.variants[0]);
      expect(data.variants[0].attributeValues).toHaveLength(2);
    });

    it("should handle multiple simultaneous validation failures", async () => {
      // Create category with limited capacity (2 values per attribute)
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
        attributeValueCount: 2,
      });
      expectDefined(category.attributes[0]);
      expectDefined(category.attributes[0].values[0]);
      expectDefined(category.attributes[0].values[1]);

      const testId = randomLowerString(8);

      const { error } = await api.products.post({
        translations: translated(
          `complex fail ${testId}`,
          "Complex validation test",
        ),
        status: "PUBLISHED",
        categoryId: category.id,
        ...ownStock([
          // Valid variant
          {
            prices: priced(999),
            inventory: { quantity: 0 },
            sku: `valid-${testId}`,
            attributeValueIds: [category.attributes[0].values[0].id],
          },
          // Duplicate combination (DUPLICATE_VARIANT_COMBINATION)
          {
            prices: priced(1499),
            inventory: { quantity: 0 },
            sku: `dup-${testId}`,
            attributeValueIds: [category.attributes[0].values[0].id],
          },
          // Exceeds capacity (VARIANT_COUNT_OUT_OF_RANGE)
          {
            prices: priced(1999),
            inventory: { quantity: 0 },
            sku: `extra-${testId}`,
            attributeValueIds: [category.attributes[0].values[1].id],
          },
        ]),
        images: [
          { position: 0, file: file(filePath1) },
          { position: 1, file: file(filePath2) },
        ],
      });

      expectDefined(error);
      expect(error.status).toBe(400);
      expect(error.value).toMatchObject({
        code: "VARIANTS_VALIDATION_FAILED",
        detail: expect.any(String),
        details: {
          subErrors: expect.arrayContaining([
            expect.objectContaining({
              code: "DUPLICATE_VARIANT_COMBINATION",
            }),
            expect.objectContaining({
              code: "VARIANT_COUNT_OUT_OF_RANGE",
            }),
          ]),
        },
      });
    });

    it("should validate at maximum allowed configuration limits", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 3,
        attributeValueCount: 3,
      });
      expectDefined(category.attributes[0]);
      expectDefined(category.attributes[0].values[0]);
      expectDefined(category.attributes[1]);
      expectDefined(category.attributes[1].values[0]);
      expectDefined(category.attributes[2]);
      expectDefined(category.attributes[2].values[0]);

      const testId = randomLowerString(8);

      // Create exactly maximum allowed variants (27)
      const variants: OwnStockVariant[] = [];
      for (const attr0 of category.attributes[0].values) {
        for (const attr1 of category.attributes[1].values) {
          for (const attr2 of category.attributes[2].values) {
            variants.push({
              prices: priced(999 + variants.length),
              inventory: { quantity: 0 },
              sku: `max-${testId}-${variants.length}`,
              attributeValueIds: [attr0.id, attr1.id, attr2.id],
            });
          }
        }
      }

      const { data, status } = await api.products.post({
        translations: translated(
          `max limits ${testId}`,
          "Maximum configuration test",
        ),
        status: "PUBLISHED",
        categoryId: category.id,
        ...ownStock(variants),
        images: Array.from({ length: 5 }, (_, i) => ({
          file: file(filePath1),
          position: i,
        })),
      });

      expect(status).toBe(201);
      expectDefined(data);
      expect(data.variants).toHaveLength(27); // 3×3×3
      expect(data.images).toHaveLength(5);
      expect(data.images.map(({ position }) => position)).toEqual([
        0, 1, 2, 3, 4,
      ]);
    });
  });

  describe("POST /products - Variant Attribute Validations", () => {
    it("should throw ATTRIBUTE_VALUE_NOT_IN_CATEGORY for invalid attribute values", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
      });
      expectDefined(category.attributes[0]);
      expectDefined(category.attributes[0].values[0]);
      expectDefined(category.attributes[0].values[1]);

      const testId = randomLowerString(8);
      const productName = `test product ${testId}`;

      const { error } = await api.products.post({
        translations: translated(productName, "Test product description"),
        status: "DRAFT",
        categoryId: category.id,
        ...ownStock([
          {
            prices: priced(999),
            inventory: { quantity: 0 },
            sku: `sku${testId}one`,
            attributeValueIds: [crypto.randomUUID()], // does not exist in db
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });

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

    it("should throw ATTRIBUTE_VALUE_NOT_IN_CATEGORY for attribute value from different category", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
      });
      const otherCategory = await createTestCategory({
        testDb,
        attributeCount: 1,
      });
      expectDefined(category.attributes[0]);
      expectDefined(otherCategory.attributes[0]);
      expectDefined(otherCategory.attributes[0].values[0]);

      const testId = randomLowerString(8);
      const productName = `test product ${testId}`;
      const filePath = `${import.meta.dir}/../public/cumin.webp`;

      const { error } = await api.products.post({
        translations: translated(productName, "Test product description"),
        status: "DRAFT",
        categoryId: category.id,
        ...ownStock([
          {
            prices: priced(999),
            inventory: { quantity: 0 },
            sku: `sku${testId}one`,
            // Use attribute value from OTHER category
            attributeValueIds: [otherCategory.attributes[0].values[0].id],
          },
        ]),
        images: [{ position: 0, file: file(filePath) }],
      });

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

    it("should throw ATTRIBUTE_VALUED_TWICE for multiple values from same attribute", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
      });
      expectDefined(category.attributes[0]);
      expectDefined(category.attributes[0].values[0]);
      expectDefined(category.attributes[0].values[1]);

      const testId = randomLowerString(8);
      const productName = `test product ${testId}`;

      const { error } = await api.products.post({
        translations: translated(productName, "Test product description"),
        status: "DRAFT",
        categoryId: category.id,
        ...ownStock([
          {
            prices: priced(999),
            inventory: { quantity: 0 },
            sku: `sku${testId}one`,
            attributeValueIds: [
              category.attributes[0].values[0].id,
              category.attributes[0].values[1].id,
            ],
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });

      expectDefined(error);
      expect(error.status).toBe(400);
      expect(error.value).toMatchObject({
        code: "VARIANTS_VALIDATION_FAILED",
        detail: expect.any(String),
        details: {
          subErrors: expect.arrayContaining([
            expect.objectContaining({
              code: "ATTRIBUTE_VALUED_TWICE",
            }),
          ]),
        },
      });
    });

    it("should create variants that all use the same subset of the category attributes", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 2,
        attributeValueCount: 2,
      });
      const [weight] = category.attributes;
      expectDefined(weight);

      const { data, status } = await api.products.post({
        translations: translated(
          `subset product ${randomLowerString(8)}`,
          "Every variant only uses the first attribute",
        ),
        status: "PUBLISHED",
        categoryId: category.id,
        ...ownStock(
          weight.values.map(({ id }, index) => ({
            prices: priced(500 + index),
            inventory: { quantity: 5 },
            attributeValueIds: [id],
          })),
        ),
        images: [{ position: 0, file: file(filePath1) }],
      });

      expect(status).toBe(201);
      expectSingle(data);
      expect(data.variants.map((v) => v.attributeValues.length)).toEqual([
        1, 1,
      ]);
    });

    it("should throw VARIANT_ATTRIBUTES_MISMATCH when variants use different attributes", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 2,
        attributeValueCount: 2,
      });
      const [weight, origin] = category.attributes;
      expectDefined(weight?.values[0]);
      expectDefined(origin?.values[0]);

      const { error } = await api.products.post({
        translations: translated(
          `mixed product ${randomLowerString(8)}`,
          "One variant has an origin, the other does not",
        ),
        status: "DRAFT",
        categoryId: category.id,
        ...ownStock([
          {
            prices: priced(500),
            inventory: { quantity: 5 },
            attributeValueIds: [weight.values[0].id],
          },
          {
            prices: priced(600),
            inventory: { quantity: 5 },
            attributeValueIds: [weight.values[0].id, origin.values[0].id],
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });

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

    it("should throw VARIANT_COUNT_OUT_OF_RANGE when exceeding category capacity", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
        attributeValueCount: 2,
      });
      expectDefined(category.attributes[0]);
      expectDefined(category.attributes[0].values[0]);
      expectDefined(category.attributes[0].values[1]);

      const testId = randomLowerString(8);
      const productName = `test product ${testId}`;

      const variants = category.attributes[0].values.map(
        (value: { id: string }, idx: number) => ({
          prices: priced(999 + idx),
          inventory: { quantity: 0 },
          sku: `sku${testId}${idx}`,
          attributeValueIds: [value.id],
        }),
      );

      // Add one more variant with empty attributeValueIds to exceed capacity
      variants.push({
        prices: priced(9999),
        inventory: { quantity: 0 },
        sku: `sku${testId}extra`,
        attributeValueIds: [],
      });

      const { error } = await api.products.post({
        translations: translated(productName, "Test product description"),
        status: "DRAFT",
        categoryId: category.id,
        ...ownStock(variants),
        images: [{ position: 0, file: file(filePath1) }],
      });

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

    it("should throw DUPLICATE_VARIANT_COMBINATION for duplicate attribute combinations", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
      });
      expectDefined(category.attributes[0]);
      expectDefined(category.attributes[0].values[0]);

      const testId = randomLowerString(8);
      const productName = `test product ${testId}`;

      const { error } = await api.products.post({
        translations: translated(productName, "Test product description"),
        status: "DRAFT",
        categoryId: category.id,
        ...ownStock([
          {
            prices: priced(999),
            inventory: { quantity: 0 },
            sku: `sku${testId}one`,
            attributeValueIds: [category.attributes[0].values[0].id],
          },
          {
            prices: priced(1499),
            inventory: { quantity: 0 },
            sku: `sku${testId}two`,
            attributeValueIds: [category.attributes[0].values[0].id],
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });

      expectDefined(error);
      expect(error.status).toBe(400);
      expect(error.value).toMatchObject({
        code: "VARIANTS_VALIDATION_FAILED",
        detail: expect.any(String),
        details: {
          subErrors: expect.arrayContaining([
            expect.objectContaining({
              code: "DUPLICATE_VARIANT_COMBINATION",
            }),
          ]),
        },
      });
    });

    it("should throw DUPLICATE_VARIANT_COMBINATION for same combination in different order", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 2,
      });
      expectDefined(category.attributes[0]);
      expectDefined(category.attributes[1]);
      expectDefined(category.attributes[0].values[0]);
      expectDefined(category.attributes[1].values[0]);

      const testId = randomLowerString(8);
      const productName = `test product ${testId}`;
      const filePath = `${import.meta.dir}/../public/cumin.webp`;

      const attr1ValueId = category.attributes[0].values[0].id;
      const attr2ValueId = category.attributes[1].values[0].id;

      const { error } = await api.products.post({
        translations: translated(productName, "Test product description"),
        status: "DRAFT",
        categoryId: category.id,
        ...ownStock([
          {
            prices: priced(999),
            inventory: { quantity: 0 },
            sku: `sku${testId}one`,
            attributeValueIds: [attr1ValueId, attr2ValueId],
          },
          {
            prices: priced(1499),
            inventory: { quantity: 0 },
            sku: `sku${testId}two`,
            attributeValueIds: [attr2ValueId, attr1ValueId],
          },
        ]),
        images: [{ position: 0, file: file(filePath) }],
      });

      expectDefined(error);
      expect(error.status).toBe(400);
      expect(error.value).toMatchObject({
        code: "VARIANTS_VALIDATION_FAILED",
        detail: expect.any(String),
        details: {
          subErrors: expect.arrayContaining([
            expect.objectContaining({
              code: "DUPLICATE_VARIANT_COMBINATION",
            }),
          ]),
        },
      });
    });

    it("should throw DUPLICATE_VARIANT_COMBINATION for duplicate empty attributeValueIds", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
      });

      const testId = randomLowerString(8);
      const productName = `test product ${testId}`;

      const { error } = await api.products.post({
        translations: translated(productName, "Test product description"),
        status: "DRAFT",
        categoryId: category.id,
        ...ownStock([
          {
            prices: priced(999),
            inventory: { quantity: 0 },
            sku: `sku${testId}one`,
            attributeValueIds: [],
          },
          {
            prices: priced(1499),
            inventory: { quantity: 0 },
            sku: `sku${testId}two`,
            attributeValueIds: [], // Both empty = duplicate combination
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });

      expectDefined(error);
      expect(error.status).toBe(400);
      expect(error.value).toMatchObject({
        code: "VARIANTS_VALIDATION_FAILED",
        detail: expect.any(String),
        details: {
          subErrors: expect.arrayContaining([
            expect.objectContaining({
              code: "DUPLICATE_VARIANT_COMBINATION",
            }),
          ]),
        },
      });
    });

    it("should succeed with exactly max capacity variants", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 2,
      });
      expectDefined(category.attributes[0]);
      expectDefined(category.attributes[1]);
      expect(category.attributes[0].values.length).toBeGreaterThanOrEqual(2);
      expect(category.attributes[1].values.length).toBeGreaterThanOrEqual(2);

      const testId = randomLowerString(8);
      const productName = `test product ${testId}`;

      // Calculate max capacity: attribute1.values × attribute2.values
      const attr1Values = category.attributes[0].values.slice(0, 2);
      const attr2Values = category.attributes[1].values.slice(0, 2);
      const maxCapacity = attr1Values.length * attr2Values.length; // 2 × 2 = 4

      const variants: OwnStockVariant[] = [];
      for (const attr1Val of attr1Values) {
        for (const attr2Val of attr2Values) {
          variants.push({
            prices: priced(999 + variants.length),
            inventory: { quantity: 0 },
            sku: `sku${testId}${variants.length}`,
            attributeValueIds: [attr1Val.id, attr2Val.id],
          });
        }
      }

      expect(variants).toHaveLength(maxCapacity);

      const { data, status } = await api.products.post({
        translations: translated(productName, "Test product description"),
        status: "PUBLISHED",
        categoryId: category.id,
        ...ownStock(variants),
        images: [{ position: 0, file: file(filePath1) }],
      });

      expect(status).toBe(201);
      expectDefined(data);
      expect(data.variants).toHaveLength(maxCapacity);
      expect(data.status).toBe("PUBLISHED");
    });

    it("should throw VARIANT_COUNT_OUT_OF_RANGE with single attribute category", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
      });
      expectDefined(category.attributes[0]);
      expect(category.attributes[0].values.length).toBeGreaterThanOrEqual(2);

      const testId = randomLowerString(8);
      const productName = `test product ${testId}`;

      // Create variants using all values
      const variants = category.attributes[0].values.map(
        (value: { id: string }, idx: number) => ({
          prices: priced(999 + idx),
          inventory: { quantity: 0 },
          sku: `sku${testId}${idx}`,
          attributeValueIds: [value.id],
        }),
      );

      // Add variant with empty attributeValueIds to exceed capacity
      variants.push({
        prices: priced(9999),
        inventory: { quantity: 0 },
        sku: `sku${testId}extra`,
        attributeValueIds: [],
      });

      const { error } = await api.products.post({
        translations: translated(productName, "Test product description"),
        status: "DRAFT",
        categoryId: category.id,
        ...ownStock(variants),
        images: [{ position: 0, file: file(filePath1) }],
      });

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

    it("should throw VARIANT_COUNT_OUT_OF_RANGE with no-attribute category (max 1 variant)", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 0,
      });

      const testId = randomLowerString(8);
      const productName = `test product ${testId}`;

      const { error } = await api.products.post({
        translations: translated(productName, "Test product description"),
        status: "DRAFT",
        categoryId: category.id,
        ...ownStock([
          {
            prices: priced(999),
            inventory: { quantity: 0 },
            sku: `sku${testId}one`,
            attributeValueIds: [],
          },
          {
            prices: priced(1499),
            inventory: { quantity: 0 },
            sku: `sku${testId}two`,
            attributeValueIds: [],
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });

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

    it("should throw DUPLICATE_VARIANT_COMBINATION for empty attributeValueIds (detected as equal attributeID) when category has required attributes", async () => {
      const category = await createTestCategory({ testDb, attributeCount: 2 });
      expectDefined(category.attributes[0]);
      expectDefined(category.attributes[1]);

      const testId = randomLowerString(8);
      const productName = `test product ${testId}`;

      const { error } = await api.products.post({
        translations: translated(productName, "Test product description"),
        status: "PUBLISHED", // Force validation
        categoryId: category.id,
        ...ownStock([
          {
            prices: priced(999),
            inventory: { quantity: 0 },
            sku: `sku${testId}one`,
            attributeValueIds: [], // Empty when category requires attributes
          },
          {
            prices: priced(1499),
            inventory: { quantity: 0 },
            sku: `sku${testId}two`,
            attributeValueIds: [],
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });

      expectDefined(error);
      expect(error.status).toBe(400);
      expect(error.value).toMatchObject({
        code: "VARIANTS_VALIDATION_FAILED",
        detail: expect.any(String),
        details: {
          subErrors: expect.arrayContaining([
            expect.objectContaining({
              code: "DUPLICATE_VARIANT_COMBINATION",
            }),
          ]),
        },
      });
    });

    it("should throw ATTRIBUTE_VALUED_TWICE for multiple occurrences of same value ID in attributeValueIds", async () => {
      const category = await createTestCategory({ testDb, attributeCount: 1 });
      expectDefined(category.attributes[0]);
      expectDefined(category.attributes[0].values[0]);

      const testId = randomLowerString(8);
      const productName = `test product ${testId}`;
      const valueId = category.attributes[0].values[0].id;

      const { error } = await api.products.post({
        translations: translated(productName, "Test product description"),
        status: "DRAFT",
        categoryId: category.id,
        ...ownStock([
          {
            prices: priced(999),
            inventory: { quantity: 0 },
            sku: `sku${testId}one`,
            attributeValueIds: [valueId, valueId], // Same ID twice
          },
        ]),
        images: [{ position: 0, file: file(filePath1) }],
      });

      expectDefined(error);
      expect(error.status).toBe(400);
      expect(error.value).toMatchObject({
        code: "VARIANTS_VALIDATION_FAILED",
        detail: expect.any(String),
        details: {
          subErrors: expect.arrayContaining([
            expect.objectContaining({
              code: "ATTRIBUTE_VALUED_TWICE",
            }),
          ]),
        },
      });
    });
  });
});

afterAll(() => expectNoDrift(testDb));
