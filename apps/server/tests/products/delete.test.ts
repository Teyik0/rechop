import { afterAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { ordersRouter } from "@rechop/server/modules/orders";
import { productsRouter } from "@rechop/server/modules/products";

import { priced, testDb } from "../setup";
import {
  createSessionCookie,
  createTestCategory,
  createTestOrder,
  createTestUser,
  expectDefined,
  expectNoDrift,
  file,
  LOCALE,
  mockUtapi,
  ownStock,
  translated,
} from "../utils/helper";

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const api = treaty(productsRouter, { headers });
const ordersApi = treaty(ordersRouter, { headers });

describe.concurrent("DELETE /products/:id - Integration Tests", () => {
  const filePath1 = `${import.meta.dir}/../public/cumin.webp`;
  const filePath2 = `${import.meta.dir}/../public/curcuma.jpg`;

  it("should delete a product successfully", async () => {
    const category = await createTestCategory({ testDb, attributeCount: 1 });
    expectDefined(category);

    const categoryAttributes = category.attributes;

    const { data: createdProduct, status: createStatus } =
      await api.products.post({
        translations: translated(
          "product to delete",
          "This product will be deleted",
        ),
        categoryId: category.id,
        status: "DRAFT",
        ...ownStock([
          {
            prices: priced(1000),
            sku: "DELETE-TEST-1",
            inventory: { quantity: 10 },
            attributeValueIds: [categoryAttributes[0]?.values[0]?.id as string],
          },
        ]),
        images: [
          { file: file(filePath1), position: 0 },
          { file: file(filePath2), position: 1 },
        ],
      });

    expect(createStatus).toBe(201);
    expectDefined(createdProduct);

    const imageIds = createdProduct.images.map((img) => img.id);
    const variantIds = createdProduct.variants.map((v) => v.id);

    const { data, status } = await api
      .products({ id: createdProduct.id })
      .delete();

    expect(status).toBe(200);
    expectDefined(data);
    expect(data).toBe("OK");

    const { data: deletedProduct, status: getStatus } = await api
      .products({ id: createdProduct.id })
      .get({ query: { locale: LOCALE } });
    expect(getStatus).toBe(404);
    expect(deletedProduct).toBeNull();

    const [images, variants] = await Promise.all([
      testDb.db.query.image.findMany({ where: { id: { in: imageIds } } }),
      testDb.db.query.productVariant.findMany({
        where: { id: { in: variantIds } },
      }),
    ]);

    expect(images).toEqual([]);
    expect(variants).toEqual([]);
  });

  it("keeps the lines of a shipped order once its product is deleted", async () => {
    const order = await createTestOrder(
      testDb,
      await createTestUser(testDb),
      "FULFILLED",
      { shippingStatus: "SHIPPED" },
    );
    const { data: placed, error } = await ordersApi
      .orders({ id: order.id })
      .get();
    expect(error).toBeNull();
    expectDefined(placed);
    const [line] = placed.items;
    expectDefined(line?.productId);

    const { status } = await api.products({ id: line.productId }).delete();
    expect(status).toBe(200);
    const kept = await ordersApi.orders({ id: order.id }).get();
    expect(kept.error).toBeNull();
    expect(kept.data).toMatchObject({
      items: [
        {
          id: line.id,
          productId: null,
          variantId: null,
          productName: line.productName,
          unitPrice: line.unitPrice,
          quantity: line.quantity,
        },
      ],
    });
  });

  it("should return an error if the product ID does not exist", async () => {
    const { status, error } = await api
      .products({ id: crypto.randomUUID() })
      .delete();

    expect(status).toBe(404);
    expect(error).toMatchObject({ value: { code: "PRODUCT_NOT_FOUND" } });
  });
});

afterAll(() => expectNoDrift(testDb));
