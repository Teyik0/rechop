import { afterAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { MAX_STOCK } from "@rechop/server/modules/inventories/model";
import { ordersRouter } from "@rechop/server/modules/orders";
import { nextOrderNumber } from "@rechop/server/modules/orders/helpers/number";
import { productsRouter } from "@rechop/server/modules/products";
import {
  refreshListing,
  refreshPerUnit,
} from "@rechop/server/modules/products/helpers/listing";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { storeRouter } from "@rechop/server/modules/stores";
import { eq } from "drizzle-orm";
import type { UnwrapSchema } from "elysia";

import {
  fulfillmentTable,
  inventoryLevelTable,
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  productTable,
  productVariantTable,
  variantInventoryTable,
} from "../../drizzle/schema";
import {
  priced,
  priceOf,
  spiceWorldPaymentAccountId,
  spiceWorldStoreId,
  testDb,
} from "../setup";
import { listingDrift, usageDrift } from "../utils/drift";
import {
  createLinkedVariant,
  createSessionCookie,
  createTestCategory,
  createTestStock,
  createTestUser,
  expectDefined,
  expectNoDrift,
  expectSingle,
  expireOrder,
  file,
  holdStock,
  inLocale,
  LOCALE,
  merchantStoreId,
  mockUtapi,
  ownStock,
  randomLowerString,
  runBlocked,
  shippingAddress,
  tenantLocation,
  testCustomer,
  translated,
} from "../utils/helper";

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const api = treaty(productsRouter, { headers });
const ordersApi = treaty(ordersRouter, { headers });

const g = 1000;
const image = `${import.meta.dir}/../public/cumin.webp`;

const category = async (attributeCount = 1, attributeValueCount = 3) => {
  const created = await createTestCategory({
    testDb,
    attributeCount,
    attributeValueCount,
  });
  const values = created.attributes[0]?.values.map(({ id }) => id) ?? [];
  return { id: created.id, values, attributes: created.attributes };
};

type PostBody = ProductModel.singlePostBody;
type Product = ProductModel.singleResult;
type Variant = Product["variants"][number];

const post = async (body: {
  categoryId?: string;
  inventories?: PostBody["inventories"];
  variants: (Partial<UnwrapSchema<typeof ProductModel.variantCreate>> &
    Pick<UnwrapSchema<typeof ProductModel.variantCreate>, "stock">)[];
}) => {
  const { id: categoryId, values } = await category();
  return await api.products.post({
    translations: translated(
      `stock product ${randomLowerString(8)}`,
      "stock test",
    ),
    status: "PUBLISHED",
    categoryId,
    ...body,
    variants: body.variants.map((variant, index) => ({
      prices: priced(100 * (index + 1)),
      attributeValueIds: [values[index] ?? ""],
      ...variant,
    })),
    images: [{ position: 0, file: file(image) }],
  });
};

const created = async (body: Parameters<typeof post>[0]) => {
  const { data } = await post(body);
  expectSingle(data);
  return data;
};

const powder = (quantity: number, lowStockAt = 0) => ({
  ref: "powder",
  name: "powder",
  dimension: "MASS" as const,
  quantity,
  lowStockAt,
});

const sachets = (quantity: number, lowStockAt = 0) =>
  created({
    inventories: [powder(quantity, lowStockAt)],
    variants: [50, 100, 250].map((grams) => ({
      stock: [{ ref: "powder", quantityPerUnit: grams * g }],
    })),
  });

const units = () =>
  created(
    ownStock([{ inventory: { quantity: 5 } }, { inventory: { quantity: 8 } }]),
  );

const patch = (
  product: Product,
  body: Parameters<ReturnType<typeof api.products>["patch"]>[0],
) =>
  api
    .products({ id: product.id })
    .patch(body, { headers: { "x-version": product.version } });

const read = async (product: Product) => {
  const { data } = await api
    .products({ id: product.id })
    .get({ query: { locale: LOCALE } });
  expectSingle(data);
  return data;
};

const valuesOf = (product: Product) =>
  product.category.attributes[0]?.values.map(({ id }) => id) ?? [];

const stockIdOf = (variant: Variant) => variant.stock?.[0]?.inventoryId ?? "";

const inventoriesOf = (productId: string) =>
  testDb.db
    .select()
    .from(inventoryTable)
    .where(eq(inventoryTable.productId, productId));

const orderOf = async (
  product: Product,
  variant: Variant,
  status: "PENDING" | "PAID" | "CANCELLED" = "PENDING",
) => {
  const orderId = Bun.randomUUIDv7();
  const orderItemId = Bun.randomUUIDv7();
  const userId = await createTestUser(testDb);
  await testDb.db.transaction(async (tx) => {
    const storeId = await merchantStoreId(tx);
    await tx.insert(orderTable).values({
      id: orderId,
      paymentAccountId: spiceWorldPaymentAccountId,
      applicationFeeAmount: 0,
      storeId,
      number: await nextOrderNumber(tx, storeId),
      customerId: await testCustomer(tx, userId),
      status,
      locale: LOCALE,
      currency: "EUR",
      expiresAt: new Date(Date.now() + 35 * 60 * 1000),
      stripeSessionId: `cs_test_${crypto.randomUUID()}`,
      subtotalAmount: priceOf(variant),
      shippingAmount: 0,
      totalAmount: priceOf(variant),
      shippingAddress,
    });
    await tx.insert(orderItemTable).values({
      id: orderItemId,
      orderId,
      productId: product.id,
      productName: inLocale(product.translations).name,
      variantId: variant.id,
      unitPrice: priceOf(variant),
      quantity: 1,
      totalPrice: priceOf(variant),
    });
    const fulfillmentId = Bun.randomUUIDv7();
    await tx.insert(fulfillmentTable).values({
      id: fulfillmentId,
      orderId,
      locationId: await tenantLocation(tx),
      status: status === "CANCELLED" ? "CANCELLED" : "PENDING",
    });
    for (const { inventoryId, quantityPerUnit } of variant.stock ?? []) {
      // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
      await tx.insert(orderItemInventoryTable).values({
        id: Bun.randomUUIDv7(),
        orderItemId,
        inventoryId,
        fulfillmentId,
        quantity: quantityPerUnit,
      });
      if (status !== "CANCELLED") {
        await holdStock(tx, inventoryId, quantityPerUnit);
      }
    }
    await refreshListing(tx, [product.id]);
  });
  return orderId;
};

const listed = async (product: Product) => {
  const { data } = await api.products.get({
    query: {
      locale: LOCALE,
      name: inLocale(product.translations).name,
      take: 1,
    },
  });
  return data?.[0];
};

describe.concurrent("Product stock", () => {
  describe("POST", () => {
    it("creates one stock that every variant draws from", async () => {
      const product = await sachets(200 * g);
      expect(product.inventories).toMatchObject([
        {
          productId: product.id,
          name: "powder",
          dimension: "MASS",
          quantity: 200 * g,
          lowStockAt: 0,
        },
      ]);
      const [inventory] = product.inventories;
      expect(product.variants).toMatchObject(
        [
          { quantityPerUnit: 50 * g, available: 4 },
          { quantityPerUnit: 100 * g, available: 2 },
          { quantityPerUnit: 250 * g, available: 0 },
        ].map(({ quantityPerUnit, available }) => ({
          available,
          stock: [{ inventoryId: inventory?.id, quantityPerUnit }],
        })),
      );
      expect(await inventoriesOf(product.id)).toHaveLength(1);
      expect(await listed(product)).toMatchObject({
        totalStock: 200 * g,
        stockDimension: "MASS",
        stockState: "low",
      });
    });

    it("creates a stock per variant", async () => {
      const product = await units();
      expect(product.variants).toMatchObject([
        { available: 5, stock: [{ quantityPerUnit: 1 }] },
        { available: 8, stock: [{ quantityPerUnit: 1 }] },
      ]);
      expect(product.inventories).toMatchObject([
        { dimension: "COUNT", quantity: 5 },
        { dimension: "COUNT", quantity: 8 },
      ]);
      expect(new Set(product.variants.map(stockIdOf)).size).toBe(2);
      expect(await listed(product)).toMatchObject({
        totalStock: 13,
        stockDimension: "COUNT",
        stockState: "in",
      });
    });

    it("creates a stock per value of one attribute, drawn by weight", async () => {
      const { id: categoryId, attributes } = await category(2, 2);
      const [origin, weight] = attributes;
      expectDefined(origin);
      expectDefined(weight);
      const product = await created({
        categoryId,
        inventories: origin.values.map(({ id }, index) => ({
          ref: id,
          name: `lot ${index}`,
          dimension: "MASS" as const,
          quantity: (index + 1) * 1000 * g,
        })),
        variants: origin.values.flatMap((lot) =>
          weight.values.map((size, index) => ({
            attributeValueIds: [lot.id, size.id],
            stock: [{ ref: lot.id, quantityPerUnit: (index + 1) * 50 * g }],
          })),
        ),
      });
      expect(product.inventories).toHaveLength(2);
      expect(
        product.variants.map(({ available }) => available).toSorted(),
      ).toEqual([10, 20, 20, 40].toSorted());
      expect(await listed(product)).toMatchObject({
        totalStock: 3000 * g,
        stockDimension: "MASS",
        stockState: "in",
      });
    });

    it("sells a kit while every stock it draws from has enough", async () => {
      const product = await created({
        inventories: [
          powder(2000 * g),
          { ref: "sachet", name: "sachet", dimension: "COUNT", quantity: 3 },
        ],
        variants: [
          {
            stock: [
              { ref: "powder", quantityPerUnit: 50 * g },
              { ref: "sachet", quantityPerUnit: 1 },
            ],
          },
        ],
      });
      expect(product.variants).toMatchObject([
        { available: 3, stockState: "in" },
      ]);
      expect(product.variants[0]?.stock).toHaveLength(2);
      expect(product.totalStock).toBeNull();
      expect(await listed(product)).toMatchObject({
        totalStock: null,
        stockDimension: null,
        stockState: "in",
      });
    });

    it("sells a variant without stock, without counting it", async () => {
      const product = await created({ variants: [{ stock: null }] });
      expect(product.inventories).toEqual([]);
      expect(product.variants).toMatchObject([
        { stock: null, available: null, stockState: "in" },
      ]);
      expect(await listed(product)).toMatchObject({
        totalStock: null,
        stockDimension: null,
        stockState: "in",
      });
    });

    const existingStockId = Bun.randomUUIDv7();
    const invalidPosts: {
      body: Parameters<typeof post>[0];
      case: string;
      detail?: string;
    }[] = [
      {
        case: "a link to a stock that is not declared",
        detail:
          'Stock ref "missing" is used by a variant but not declared in inventories',
        body: {
          variants: [{ stock: [{ ref: "missing", quantityPerUnit: 1 }] }],
        },
      },
      {
        case: "a stock no variant uses",
        detail: 'Stock ref "powder" is declared but no variant draws from it',
        body: { inventories: [powder(1)], variants: [{ stock: null }] },
      },
      {
        case: "a stock ref declared twice",
        detail: 'Stock ref "powder" is declared twice',
        body: {
          inventories: [powder(1), { ...powder(1), name: "other" }],
          variants: [{ stock: [{ ref: "powder", quantityPerUnit: 1 }] }],
        },
      },
      {
        case: "a stock ref declared twice, with a ref used but never declared",
        detail: 'Stock ref "powder" is declared twice',
        body: {
          inventories: [powder(1), { ...powder(1), name: "other" }],
          variants: [
            { stock: [{ ref: "powder", quantityPerUnit: 1 }] },
            { stock: [{ ref: "missing", quantityPerUnit: 1 }] },
          ],
        },
      },
      {
        case: "a variant linked twice to the same new stock",
        detail: "A variant links to the same stock twice",
        body: {
          inventories: [powder(1)],
          variants: [
            {
              stock: [
                { ref: "powder", quantityPerUnit: 1 },
                { ref: "powder", quantityPerUnit: 2 },
              ],
            },
          ],
        },
      },
      {
        case: "a variant linked twice to the same existing stock",
        detail: "A variant links to the same stock twice",
        body: {
          variants: [
            {
              stock: [
                { inventoryId: existingStockId, quantityPerUnit: 1 },
                { inventoryId: existingStockId, quantityPerUnit: 2 },
              ],
            },
          ],
        },
      },
      {
        case: "a variant with an empty stock",
        body: { variants: [{ stock: [] }] },
      },
      {
        case: "a quantity per unit of 0",
        body: {
          inventories: [powder(1)],
          variants: [{ stock: [{ ref: "powder", quantityPerUnit: 0 }] }],
        },
      },
      {
        case: "an amount above MAX_STOCK",
        body: {
          inventories: [powder(MAX_STOCK + 1)],
          variants: [{ stock: [{ ref: "powder", quantityPerUnit: 1 }] }],
        },
      },
    ];
    it.each(invalidPosts)("rejects $case", async ({ body, detail }) => {
      const { status, error } = await post(body);
      expect(status).toBe(422);
      expect(error?.value).toMatchObject({
        type: "validation",
        on: "body",
        ...(detail && { detail }),
      });
    });

    it("rejects a link to a stock that does not exist, and writes nothing", async () => {
      const { id: categoryId, values } = await category();
      const inventoryId = Bun.randomUUIDv7();
      const { status, error } = await post({
        categoryId,
        variants: [
          {
            attributeValueIds: [values[0] ?? ""],
            stock: [{ inventoryId, quantityPerUnit: 1 }],
          },
        ],
      });
      expect(status).toBe(422);
      expect(error?.value).toMatchObject({
        code: "STOCK_NOT_FOUND",
        field: "variants",
        ids: [inventoryId],
        detail: `There is no stock ${inventoryId} to link a variant to. Use inventory ids from list_inventories.`,
      });
      expect(
        await testDb.db.$count(
          productTable,
          eq(productTable.categoryId, categoryId),
        ),
      ).toBe(0);
    });

    it("rejects two stocks with the same name", async () => {
      const { status, error } = await post({
        inventories: [powder(1), { ...powder(1), ref: "other" }],
        variants: [
          { stock: [{ ref: "powder", quantityPerUnit: 1 }] },
          { stock: [{ ref: "other", quantityPerUnit: 1 }] },
        ],
      });
      expect(status).toBe(409);
      expect(error?.value).toMatchObject({ code: "STOCK_NAME_ALREADY_EXISTS" });
    });
  });

  describe("PATCH", () => {
    it.each([
      {
        case: "a link to a stock ref that is not declared",
        detail:
          'Stock ref "missing" is used by a variant but not declared in inventories',
        body: ({ variants: [variant] }: Product) => ({
          variants: {
            update: [
              {
                id: variant?.id ?? "",
                stock: [{ ref: "missing", quantityPerUnit: 1 }],
              },
            ],
          },
        }),
      },
      {
        case: "a created stock no variant uses",
        detail: 'Stock ref "powder" is declared but no variant draws from it',
        body: () => ({ inventories: { create: [powder(1)] } }),
      },
      {
        case: "a variant linked twice to the same stock",
        detail: "A variant links to the same stock twice",
        body: ({ variants: [variant], inventories: [stock] }: Product) => ({
          variants: {
            update: [
              {
                id: variant?.id ?? "",
                stock: [
                  { inventoryId: stock?.id ?? "", quantityPerUnit: 1 },
                  { inventoryId: stock?.id ?? "", quantityPerUnit: 2 },
                ],
              },
            ],
          },
        }),
      },
    ])("rejects $case, and writes nothing", async ({ body, detail }) => {
      const product = await sachets(200 * g);
      const before = await read(product);
      const { status, error } = await patch(product, body(product));
      expect(status).toBe(422);
      expect(error?.value).toMatchObject({ type: "validation", detail });
      expect(await read(product)).toEqual(before);
    });

    it("moves a stock by adjust, renames it and sets its threshold", async () => {
      const product = await sachets(200 * g);
      const [inventory] = product.inventories;
      expectDefined(inventory);
      const { data } = await patch(product, {
        inventories: {
          update: [
            {
              id: inventory.id,
              name: "cinnamon",
              adjust: 300 * g,
              lowStockAt: 600 * g,
            },
          ],
        },
      });
      expectSingle(data);
      expect(data.version).toBe(product.version + 1);
      expect(data.variants.map(({ available }) => available)).toEqual([
        10, 5, 2,
      ]);
      expect(data.inventories).toMatchObject([
        { name: "cinnamon", quantity: 500 * g, lowStockAt: 600 * g },
      ]);
      expect(await listed(data)).toMatchObject({ stockState: "low" });
    });

    it("refuses an adjust that would take a stock below 0, and writes nothing", async () => {
      const product = await units();
      const [first, second] = product.inventories;
      expectDefined(first);
      expectDefined(second);
      const { status, error } = await patch(product, {
        translations: {
          update: [{ locale: LOCALE, name: `renamed ${randomLowerString(8)}` }],
        },
        inventories: {
          update: [
            { id: first.id, adjust: 2 },
            { id: second.id, adjust: -9 },
          ],
        },
      });
      expect(status).toBe(409);
      expect(error?.value).toMatchObject({ code: "INSUFFICIENT_STOCK" });
      expect(await read(product)).toEqual(product);
    });

    it("refuses an adjust of 0", async () => {
      const product = await sachets(200 * g);
      const { status } = await patch(product, {
        inventories: {
          update: [
            { id: stockIdOf(product.variants[0] as Variant), adjust: 0 },
          ],
        },
      });
      expect(status).toBe(422);
    });

    it("refuses an adjust above MAX_STOCK, and writes nothing", async () => {
      const product = await sachets(200 * g);
      const { status, error } = await patch(product, {
        inventories: {
          update: [{ id: product.inventories[0]?.id ?? "", adjust: MAX_STOCK }],
        },
      });
      expect(status).toBe(409);
      expect(error?.value).toMatchObject({ code: "STOCK_LIMIT_EXCEEDED" });
      expect(await read(product)).toEqual(product);
    });

    it("adds a variant to an existing stock", async () => {
      const product = await sachets(200 * g);
      const [, , value] = valuesOf(product);
      expectDefined(value);
      const inventoryId = product.inventories[0]?.id ?? "";
      const { data } = await patch(product, {
        variants: {
          delete: [product.variants[2]?.id ?? ""],
          create: [
            {
              prices: priced(50),
              attributeValueIds: [value],
              stock: [{ inventoryId, quantityPerUnit: 20 * g }],
            },
          ],
        },
      });
      expectSingle(data);
      expect(data.inventories).toHaveLength(1);
      expect(
        data.variants.find(
          ({ stock }) => stock?.[0]?.quantityPerUnit === 20 * g,
        ),
      ).toMatchObject({ available: 10 });
    });

    it("deletes a variant with its stock, never leaving a stock unused", async () => {
      const product = await units();
      const [kept, removed] = product.variants;
      expectDefined(kept);
      expectDefined(removed);
      const orphaned = await patch(product, {
        variants: { delete: [removed.id] },
      });
      expect(orphaned.status).toBe(400);
      expect(orphaned.error?.value).toMatchObject({
        code: "INVALID_STOCK",
        field: "inventories",
      });
      expect(await read(product)).toEqual(product);

      const { status } = await patch(product, {
        variants: { delete: [removed.id] },
        inventories: { delete: [stockIdOf(removed)] },
      });
      expect(status).toBe(200);
      expect((await inventoriesOf(product.id)).map(({ id }) => id)).toEqual([
        stockIdOf(kept),
      ]);
    });

    it("refuses to delete a stock a variant still draws from, and writes nothing", async () => {
      const product = await units();
      const { status, error } = await patch(product, {
        inventories: { delete: [product.inventories[0]?.id ?? ""] },
      });
      expect(status).toBe(400);
      expect(error?.value).toMatchObject({
        code: "INVALID_STOCK",
        field: "inventories.delete",
      });
      expect(await read(product)).toEqual(product);
    });

    it("rejects stocks of another product", async () => {
      const [product, other] = await Promise.all([units(), units()]);
      const foreign = other.inventories[0]?.id ?? "";
      for (const inventories of [
        { update: [{ id: foreign, adjust: 1 }] },
        { delete: [foreign] },
        { release: [foreign] },
      ]) {
        // biome-ignore lint/performance/noAwaitInLoops: the second request reads what the first left
        const { status, error } = await patch(product, { inventories });
        expect(status).toBe(422);
        expect(error?.value).toMatchObject({
          code: "PATCH_REJECTED",
          details: {
            problems: [
              {
                field: "inventories",
                code: "PRODUCT_STOCK_NOT_FOUND",
                ids: [foreign],
                detail: `This product owns no stock ${foreign} to update, delete or release. Use the ids of its own stocks from get_product.`,
              },
            ],
          },
        });
      }
      expect(await read(other)).toEqual(other);
    });

    it.each([
      { change: "updated and deleted", twice: { delete: true, update: true } },
      {
        change: "updated and released",
        twice: { release: true, update: true },
      },
      {
        change: "deleted and released",
        twice: { delete: true, release: true },
      },
      { change: "released twice", twice: { releaseTwice: true } },
    ])("rejects a stock $change in one request", async ({ twice }) => {
      const product = await units();
      const id = product.inventories[0]?.id ?? "";
      const { status } = await patch(product, {
        inventories: {
          ...("update" in twice && { update: [{ id, adjust: 1 }] }),
          ...("delete" in twice && { delete: [id] }),
          ...("release" in twice && { release: [id] }),
          ...("releaseTwice" in twice && { release: [id, id] }),
        },
      });
      expect(status).toBe(422);
    });

    it("moves every variant to one new stock, in one request", async () => {
      const product = await units();
      const { data } = await patch(product, {
        inventories: {
          create: [powder(1000 * g)],
          delete: product.inventories.map(({ id }) => id),
        },
        variants: {
          update: product.variants.map(({ id }, index) => ({
            id,
            stock: [{ ref: "powder", quantityPerUnit: (index + 1) * 100 * g }],
          })),
        },
      });
      expectSingle(data);
      expect(data.inventories).toMatchObject([
        { name: "powder", dimension: "MASS", quantity: 1000 * g },
      ]);
      expect(data.variants.map(({ available }) => available)).toEqual([10, 5]);
      expect(await inventoriesOf(product.id)).toHaveLength(1);
      expect(await listed(data)).toMatchObject({
        totalStock: 1000 * g,
        stockDimension: "MASS",
      });
    });

    it("gives each variant a stock of its own while deleting and creating variants, in one request", async () => {
      const product = await sachets(200 * g);
      const [first, second, third] = product.variants;
      expectDefined(first);
      expectDefined(second);
      expectDefined(third);
      const { data } = await patch(product, {
        inventories: {
          create: ["a", "b", "c"].map((ref, index) => ({
            ref,
            name: `stock ${ref}`,
            dimension: "COUNT" as const,
            quantity: index + 1,
          })),
          delete: product.inventories.map(({ id }) => id),
        },
        variants: {
          delete: [third.id],
          update: [
            { id: first.id, stock: [{ ref: "a", quantityPerUnit: 1 }] },
            { id: second.id, stock: [{ ref: "b", quantityPerUnit: 1 }] },
          ],
          create: [
            {
              prices: priced(900),
              attributeValueIds: [valuesOf(product)[2] ?? ""],
              stock: [{ ref: "c", quantityPerUnit: 1 }],
            },
          ],
        },
      });
      expectSingle(data);
      expect(data.inventories).toHaveLength(3);
      expect(
        data.variants.map(({ available }) => available).toSorted(),
      ).toEqual([1, 2, 3]);
      expect(await listed(data)).toMatchObject({
        totalStock: 6,
        stockDimension: "COUNT",
      });
    });

    it("stops counting the stock of a variant", async () => {
      const product = await created(ownStock([{ inventory: { quantity: 0 } }]));
      const [variant] = product.variants;
      expectDefined(variant);
      expect(product.stockState).toBe("out");
      const { data } = await patch(product, {
        inventories: { delete: [stockIdOf(variant)] },
        variants: { update: [{ id: variant.id, stock: null }] },
      });
      expect(data).toMatchObject({
        stockState: "in",
        totalStock: null,
        inventories: [],
        variants: [{ stock: null, available: null }],
      });
    });

    it("rejects a link to a stock that does not exist, and writes nothing", async () => {
      const product = await units();
      const missing = Bun.randomUUIDv7();
      const { status, error } = await patch(product, {
        translations: {
          update: [{ locale: LOCALE, name: `renamed ${randomLowerString(8)}` }],
        },
        variants: {
          update: [
            {
              id: product.variants[0]?.id ?? "",
              stock: [
                {
                  inventoryId: stockIdOf(product.variants[0] as Variant),
                  quantityPerUnit: 1,
                },
                { inventoryId: missing, quantityPerUnit: 1 },
              ],
            },
          ],
        },
      });
      expect(status).toBe(422);
      expect(error?.value).toMatchObject({
        code: "PATCH_REJECTED",
        details: {
          problems: [
            { field: "variants", code: "STOCK_NOT_FOUND", ids: [missing] },
          ],
        },
      });
      expect(await read(product)).toEqual(product);
    });
  });

  describe("stocks of other products", () => {
    const bundleOf = async (component: Product, quantityPerUnit: number) =>
      await created({
        variants: [
          {
            prices: priced(999),
            stock: [
              {
                inventoryId: component.inventories[0]?.id ?? "",
                quantityPerUnit,
              },
            ],
          },
        ],
      });

    it("reads a bundle from the stock of its component, as it moves", async () => {
      const component = await sachets(200 * g);
      const bundle = await bundleOf(component, 100 * g);
      expect(bundle).toMatchObject({
        stockState: "in",
        totalStock: null,
        variants: [{ available: 2 }],
      });
      expect(bundle.inventories).toMatchObject([{ productId: component.id }]);

      const drawn = await patch(component, {
        inventories: {
          update: [{ id: component.inventories[0]?.id ?? "", adjust: -50 * g }],
        },
      });
      expectSingle(drawn.data);
      expect(await read(bundle)).toMatchObject({
        version: bundle.version,
        stockState: "in",
        variants: [{ available: 1 }],
      });
      expect(await listingDrift(testDb)).not.toContain(bundle.id);

      const emptied = await patch(drawn.data, {
        inventories: {
          update: [
            { id: component.inventories[0]?.id ?? "", adjust: -100 * g },
          ],
        },
      });
      expect(emptied.status).toBe(200);
      expect(await read(bundle)).toMatchObject({
        version: bundle.version,
        stockState: "out",
        totalStock: null,
        variants: [{ available: 0, stockState: "out" }],
      });
      expect(await listed(bundle)).toMatchObject({
        stockState: "out",
        totalStock: null,
        stockDimension: null,
        stockCount: 1,
      });
      expect(await listingDrift(testDb)).not.toContain(bundle.id);
      const { data: out } = await api.products.get({
        query: {
          locale: LOCALE,
          name: inLocale(bundle.translations).name,
          stock: "out",
        },
      });
      expect(out?.map(({ id }) => id)).toEqual([bundle.id]);
    });

    it("refuses to delete a product whose stock another product draws from", async () => {
      const component = await units();
      const bundle = await bundleOf(component, 1);
      const refused = await api.products({ id: component.id }).delete();
      expect(refused.status).toBe(409);
      expect(refused.error?.value).toMatchObject({
        code: "PRODUCT_STOCK_SHARED",
      });
      expect(await read(component)).toEqual(component);

      expect((await api.products({ id: bundle.id }).delete()).status).toBe(200);
      expect((await api.products({ id: component.id }).delete()).status).toBe(
        200,
      );
    });

    it("refuses to delete a stock another product draws from, and writes nothing", async () => {
      const component = await units();
      const [first] = component.variants;
      expectDefined(first);
      await bundleOf(component, 1);
      const { status, error } = await patch(component, {
        inventories: {
          create: [
            { ref: "new", name: "new", dimension: "COUNT", quantity: 1 },
          ],
          delete: [stockIdOf(first)],
        },
        variants: {
          update: [
            { id: first.id, stock: [{ ref: "new", quantityPerUnit: 1 }] },
          ],
        },
      });
      expect(status).toBe(409);
      expect(error?.value).toMatchObject({ code: "STOCK_IN_USE" });
      expect(await read(component)).toEqual(component);
    });

    const releasable = async (name = `released ${randomLowerString(8)}`) =>
      await created({
        inventories: [{ ref: "own", name, dimension: "COUNT", quantity: 5 }],
        variants: [{ stock: [{ ref: "own", quantityPerUnit: 1 }] }],
      });

    it("deletes a product once it releases the stock another product draws from", async () => {
      const component = await releasable();
      const [released] = component.inventories;
      expectDefined(released);
      const bundle = await bundleOf(component, 1);
      expect(
        (await patch(component, { inventories: { release: [released.id] } }))
          .status,
      ).toBe(200);

      expect((await api.products({ id: component.id }).delete()).status).toBe(
        200,
      );
      expect(await read(bundle)).toMatchObject({
        inventories: [{ id: released.id, productId: null }],
      });
    });

    it("releases a stock another product draws from as a shared stock, and draws from a new one", async () => {
      const component = await releasable();
      const [variant] = component.variants;
      const [released] = component.inventories;
      expectDefined(variant);
      expectDefined(released);
      const bundle = await bundleOf(component, 1);
      const { data } = await patch(component, {
        inventories: {
          create: [
            { ref: "new", name: "new", dimension: "COUNT", quantity: 3 },
          ],
          release: [released.id],
        },
        variants: {
          update: [
            { id: variant.id, stock: [{ ref: "new", quantityPerUnit: 1 }] },
          ],
        },
      });
      expect(data).toMatchObject({
        version: component.version + 1,
        totalStock: 3,
        inventories: [{ name: "new", productId: component.id }],
      });
      expect(await read(bundle)).toMatchObject({
        totalStock: null,
        inventories: [{ id: released.id, productId: null, productName: null }],
      });

      const [bundled] = bundle.variants;
      expectDefined(bundled);
      const unlinked = await patch(await read(bundle), {
        variants: { update: [{ id: bundled.id, stock: null }] },
      });
      expect(unlinked.status).toBe(200);
      const [shared] = await testDb.db
        .select()
        .from(inventoryTable)
        .where(eq(inventoryTable.id, released.id));
      expect(shared).toMatchObject({ productId: null, onHand: 5, reserved: 0 });
    });

    it("releases a stock its variants still draw from, and reads it as a shared stock", async () => {
      const product = await releasable();
      const [released] = product.inventories;
      expectDefined(released);
      const { data } = await patch(product, {
        inventories: { release: [released.id] },
      });
      expect(data).toMatchObject({
        totalStock: null,
        inventories: [{ id: released.id, productId: null, productName: null }],
        variants: [{ available: 5, stock: [{ inventoryId: released.id }] }],
      });
      expect(await inventoriesOf(product.id)).toEqual([]);
    });

    it("refuses to release a stock under the name of a shared stock, and writes nothing", async () => {
      const name = `taken ${randomLowerString(8)}`;
      await createTestStock(testDb, { name });
      const product = await releasable(name);
      const { status, error } = await patch(product, {
        inventories: { release: [product.inventories[0]?.id ?? ""] },
      });
      expect(status).toBe(409);
      expect(error?.value).toMatchObject({ code: "STOCK_NAME_ALREADY_EXISTS" });
      expect(await read(product)).toEqual(product);
    });

    it("counts its own stock once a product stops drawing from other products", async () => {
      const component = await units();
      const bundle = await bundleOf(component, 1);
      const [variant] = bundle.variants;
      expectDefined(variant);
      const { data } = await patch(bundle, {
        inventories: {
          create: [
            { ref: "own", name: "own", dimension: "COUNT", quantity: 4 },
          ],
        },
        variants: {
          update: [
            { id: variant.id, stock: [{ ref: "own", quantityPerUnit: 2 }] },
          ],
        },
      });
      expect(data).toMatchObject({
        totalStock: 4,
        variants: [{ available: 2 }],
      });
    });
  });

  describe("reservations", () => {
    it.each([
      { mode: "own stock", setup: units, stocks: 2 },
      { mode: "shared stock", setup: () => sachets(200 * g), stocks: 1 },
    ])(
      "refuses to delete a $mode variant a pending order reserves, and writes nothing",
      async ({ setup }) => {
        const product = await setup();
        const [reserved] = product.variants;
        expectDefined(reserved);
        await orderOf(product, reserved);
        const before = await read(product);
        const { status, error } = await patch(product, {
          variants: { delete: [reserved.id] },
          ...(product.inventories.length > 1 && {
            inventories: { delete: [stockIdOf(reserved)] },
          }),
        });
        expect(status).toBe(409);
        expect(error?.value).toMatchObject({ code: "VARIANT_RESERVED" });
        expect(await read(product)).toEqual(before);
      },
    );

    it("refuses to change the attribute values of a variant a pending order reserves, and writes nothing", async () => {
      const product = await units();
      const [reserved, free] = product.variants;
      expectDefined(reserved);
      expectDefined(free);
      const values = valuesOf(product);
      await orderOf(product, reserved);
      const before = await read(product);
      const { status, error } = await patch(product, {
        variants: {
          update: [{ id: reserved.id, attributeValueIds: [values[2] ?? ""] }],
        },
      });
      expect(status).toBe(409);
      expect(error?.value).toMatchObject({ code: "VARIANT_RESERVED" });
      expect(await read(product)).toEqual(before);

      const relabeled = await patch(product, {
        variants: {
          update: [{ id: free.id, attributeValueIds: [values[2] ?? ""] }],
        },
      });
      expect(relabeled.status).toBe(200);
    });

    it("changes the attribute values of a variant whose orders are paid", async () => {
      const product = await units();
      const [variant] = product.variants;
      expectDefined(variant);
      const values = valuesOf(product);
      await orderOf(product, variant, "PAID");
      const { status } = await patch(product, {
        variants: {
          update: [{ id: variant.id, attributeValueIds: [values[2] ?? ""] }],
        },
      });
      expect(status).toBe(200);
    });

    it("refuses to move a product a pending order reserves to another category", async () => {
      const product = await units();
      const [reserved, free] = product.variants;
      expectDefined(reserved);
      expectDefined(free);
      const target = await category();
      await orderOf(product, reserved);
      const before = await read(product);
      const { status, error } = await patch(product, {
        categoryId: target.id,
        variants: {
          update: [
            { id: reserved.id, attributeValueIds: [target.values[0] ?? ""] },
            { id: free.id, attributeValueIds: [target.values[1] ?? ""] },
          ],
        },
      });
      expect(status).toBe(409);
      expect(error?.value).toMatchObject({ code: "VARIANT_RESERVED" });
      expect(await read(product)).toEqual(before);
    });

    const replaced = (product: Product) => ({
      inventories: {
        create: [
          {
            ref: "oil",
            name: "oil",
            dimension: "VOLUME" as const,
            quantity: 1000,
          },
        ],
        delete: product.inventories.map(({ id }) => id),
      },
      variants: {
        update: product.variants.map(({ id }) => ({
          id,
          stock: [{ ref: "oil", quantityPerUnit: 100 }],
        })),
      },
    });

    it("refuses to delete a stock a pending order reserves, and writes nothing", async () => {
      const product = await sachets(200 * g);
      const [variant] = product.variants;
      expectDefined(variant);
      await orderOf(product, variant);
      const before = await read(product);
      const { status, error } = await patch(product, replaced(product));
      expect(status).toBe(409);
      expect(error?.value).toMatchObject({ code: "STOCK_RESERVED" });
      expect(await read(product)).toEqual(before);
    });

    it("draws a reserved variant from another stock, and keeps what its orders reserved", async () => {
      const product = await sachets(200 * g);
      const [variant] = product.variants;
      expectDefined(variant);
      const orderId = await orderOf(product, variant);
      const { status, data } = await patch(product, {
        inventories: {
          create: [
            { ref: "tin", name: "tin", dimension: "COUNT", quantity: 7 },
          ],
        },
        variants: {
          update: [
            { id: variant.id, stock: [{ ref: "tin", quantityPerUnit: 1 }] },
          ],
        },
      });
      expect(status).toBe(200);
      expect(data?.variants[0]).toMatchObject({ available: 7 });
      expect(
        await testDb.db
          .select({
            inventoryId: orderItemInventoryTable.inventoryId,
            quantity: orderItemInventoryTable.quantity,
          })
          .from(orderItemInventoryTable)
          .innerJoin(
            orderItemTable,
            eq(orderItemTable.id, orderItemInventoryTable.orderItemId),
          )
          .where(eq(orderItemTable.orderId, orderId)),
      ).toEqual(
        (variant.stock ?? []).map(({ inventoryId, quantityPerUnit }) => ({
          inventoryId,
          quantity: quantityPerUnit,
        })),
      );
    });

    it("deletes a stock once its paid orders are shipped, and keeps what they sold", async () => {
      const product = await sachets(200 * g);
      const [variant] = product.variants;
      expectDefined(variant);
      const orderId = await orderOf(product, variant, "PAID");
      const before = await read(product);
      const refused = await patch(product, replaced(product));
      expect(refused.error?.value).toMatchObject({ code: "STOCK_RESERVED" });
      expect(await read(product)).toEqual(before);

      const { data: order } = await ordersApi.orders({ id: orderId }).get();
      const [parcel] = order?.fulfillments ?? [];
      expectDefined(parcel);
      const prepared = await ordersApi
        .orders({ id: orderId })
        .fulfillments({ fulfillmentId: parcel.id })
        .patch({
          status: "PREPARED",
        });
      expect(prepared.error).toBeNull();
      const unshipped = await patch(product, replaced(product));
      expect(unshipped.error?.value).toMatchObject({ code: "STOCK_RESERVED" });

      const shipped = await ordersApi
        .orders({ id: orderId })
        .fulfillments({ fulfillmentId: parcel.id })
        .patch({
          status: "SHIPPED",
          trackingNumber: "6A123",
        });
      expect(shipped.error).toBeNull();
      const { status } = await patch(product, replaced(product));
      expect(status).toBe(200);
      expect(
        await testDb.db
          .select({
            inventoryId: orderItemInventoryTable.inventoryId,
            quantity: orderItemInventoryTable.quantity,
            unitPrice: orderItemTable.unitPrice,
          })
          .from(orderItemInventoryTable)
          .innerJoin(
            orderItemTable,
            eq(orderItemTable.id, orderItemInventoryTable.orderItemId),
          )
          .where(eq(orderItemTable.orderId, orderId)),
      ).toEqual([
        {
          inventoryId: null,
          quantity: 50 * g,
          unitPrice: priceOf(variant),
        },
      ]);
    });

    it("deletes a variant whose orders are paid or cancelled", async () => {
      const product = await units();
      const [variant] = product.variants;
      expectDefined(variant);
      await orderOf(product, variant, "PAID");
      await orderOf(product, variant, "CANCELLED");
      const { status } = await patch(product, {
        variants: { delete: [variant.id] },
        inventories: { release: [stockIdOf(variant)] },
      });
      expect(status).toBe(200);
    });

    it("refuses to delete a product a pending order reserves", async () => {
      const product = await units();
      const [variant] = product.variants;
      expectDefined(variant);
      const orderId = await orderOf(product, variant);
      const refused = await api.products({ id: product.id }).delete();
      expect(refused.status).toBe(409);
      expect(refused.error?.value).toMatchObject({ code: "PRODUCT_RESERVED" });
      expect(await inventoriesOf(product.id)).toHaveLength(2);

      const order = await testDb.db.query.order.findFirst({
        where: { id: orderId },
      });
      expectDefined(order);
      await expireOrder(order);
      const { status } = await api.products({ id: product.id }).delete();
      expect(status).toBe(200);
    });
  });

  it("sees a write that bypasses refreshListing, which the API never does", async () => {
    const product = await units();
    const [variant] = product.variants;
    expectDefined(variant);
    await testDb.db.transaction(async (tx) => {
      await tx
        .update(inventoryLevelTable)
        .set({ onHand: 0 })
        .where(eq(inventoryLevelTable.inventoryId, stockIdOf(variant)));
      await tx
        .update(inventoryTable)
        .set({ onHand: 0 })
        .where(eq(inventoryTable.id, stockIdOf(variant)));
    });
    expect(await listingDrift(testDb)).toContain(product.id);
    await refreshListing(testDb.db, [product.id]);
    expect(await listingDrift(testDb)).not.toContain(product.id);
  });

  describe("views", () => {
    const anyone = treaty(storeRouter).stores({ storeId: spiceWorldStoreId });

    it("shows anyone the stock as a state, never as counts", async () => {
      const product = await sachets(200 * g);
      const [bySlug, byId, listing] = await Promise.all([
        anyone.products
          .slug({ slug: inLocale(product.translations).slug })
          .get({ query: { locale: LOCALE } }),
        anyone.products({ id: product.id }).get({ query: { locale: LOCALE } }),
        anyone.products.get({
          query: {
            locale: LOCALE,
            name: inLocale(product.translations).name,
            take: 1,
          },
        }),
      ]);
      for (const view of [bySlug.data, byId.data]) {
        expect(view).toMatchObject({
          stockState: "low",
          priceMin: 100,
          priceMax: 300,
        });
        expect(view).not.toHaveProperty("totalStock");
        expect(view).not.toHaveProperty("inventories");
        expect(view?.variants).toHaveLength(3);
        for (const variant of view?.variants ?? []) {
          expect(variant).toHaveProperty("stockState");
          expect(variant).not.toHaveProperty("available");
          expect(variant).not.toHaveProperty("stock");
        }
      }
      expect(listing.data?.[0]).toMatchObject({
        id: product.id,
        stockState: "low",
      });
      expect(listing.data?.[0]).not.toHaveProperty("totalStock");
    });

    it("shows admins the counts, in a response no shared cache keeps", async () => {
      const product = await sachets(200 * g);
      const { data, response } = await api.products
        .slug({ slug: inLocale(product.translations).slug })
        .get({ query: { locale: LOCALE } });
      expectSingle(data);
      expect(data).toMatchObject({
        totalStock: 200 * g,
        variants: [{ available: 4 }, { available: 2 }, { available: 0 }],
      });
      expect(response.headers.get("cache-control")).toBe("private, no-store");
    });
  });

  describe("concurrent writes", () => {
    it("refreshes the stock a variant moves to while its product is being deleted", async () => {
      const [from, to] = [
        await createTestStock(testDb),
        await createTestStock(testDb),
      ];
      const variant = await createLinkedVariant(testDb, [
        { inventoryId: from.id, quantityPerUnit: 2 },
      ]);
      const { error } = await runBlocked(
        testDb,
        (tx) =>
          tx
            .select()
            .from(inventoryTable)
            .where(eq(inventoryTable.id, from.id))
            .for("update"),
        () => api.products({ id: variant.productId }).delete(),
        async (tx) => {
          await tx
            .update(variantInventoryTable)
            .set({ inventoryId: to.id })
            .where(eq(variantInventoryTable.variantId, variant.id));
          await refreshPerUnit(tx, [from.id, to.id]);
        },
      );
      expect(error).toBeNull();
      expect(
        await testDb.db.query.product.findFirst({
          where: { id: variant.productId },
        }),
      ).toBeUndefined();
      expect(await usageDrift(testDb)).not.toContain(to.id);
    });

    it("edits a price once a variant locked before its product is released", async () => {
      const stock = await createTestStock(testDb);
      const variant = await createLinkedVariant(testDb, [
        { inventoryId: stock.id, quantityPerUnit: 1 },
      ]);
      const product = await testDb.db.query.product.findFirst({
        where: { id: variant.productId },
      });
      expectDefined(product);
      const { error } = await runBlocked(
        testDb,
        (tx) =>
          tx
            .select()
            .from(productVariantTable)
            .where(eq(productVariantTable.id, variant.id))
            .for("update"),
        () =>
          api.products({ id: product.id }).patch(
            {
              variants: {
                update: [{ id: variant.id, prices: { update: priced(1234) } }],
              },
            },
            { headers: { "x-version": product.version } },
          ),
        (tx) =>
          tx
            .select()
            .from(productTable)
            .where(eq(productTable.id, product.id))
            .for("update"),
      );
      expect(error).toBeNull();
      expect(
        await testDb.db.query.price.findFirst({
          where: { variantId: variant.id },
          columns: { amount: true },
        }),
      ).toEqual({ amount: 1234 });
    });
  });
});

afterAll(() => expectNoDrift(testDb));
