import { afterAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { productsRouter } from "@spice-world/server/modules/products";

import { testDb } from "../setup";
import {
  createSessionCookie,
  createTestCategory,
  createTestProducts,
  expectDefined,
  expectNoDrift,
  file,
  LOCALE,
  mockUtapi,
  ownStock,
  translated,
} from "../utils/helper";

await mockUtapi();
const api = treaty(productsRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

describe.concurrent("PATCH /products/bulk - Integration Tests", () => {
  it("reports the product listings to refetch only when it succeeds", async () => {
    const [product] = await createTestProducts(testDb, 1, "DRAFT");
    expectDefined(product);

    const updated = await api.products.bulk.patch({
      ids: [product.id],
      status: "ARCHIVED",
    });
    expect(updated.status).toBe(200);
    expect(
      JSON.parse(updated.response.headers.get("x-furin-queries") ?? "[]"),
    ).toEqual(
      expect.arrayContaining([
        { id: "/products", scope: {} },
        { id: "/products/facets", scope: {} },
      ]),
    );

    const missing = await api.products.bulk.patch({
      ids: [Bun.randomUUIDv7()],
      status: "ARCHIVED",
    });
    expect(missing.status).toBe(404);
    expect(missing.response.headers.get("x-furin-queries")).toBeNull();
  });

  const filePath1 = `${import.meta.dir}/../public/cumin.webp`;
  const files = [file(filePath1)];

  it("should bulk update status without affecting variants", async () => {
    const category = await createTestCategory({ testDb, attributeCount: 1 });
    expectDefined(category);

    const categoryAttributes = category.attributes;

    const randomSuffix = Math.random()
      .toString(36)
      .slice(2, 8)
      .replace(/[0-9]/gu, "x");
    const { data: product1, status: s1 } = await api.products.post({
      translations: translated(
        `bulk status test ${randomSuffix}`,
        "Test product 1",
      ),
      categoryId: category.id,
      status: "DRAFT",
      ...ownStock([
        {
          price: 1000,
          sku: "BULK-STATUS-1",
          inventory: { quantity: 10 },
          attributeValueIds: [categoryAttributes[0]?.values[0]?.id as string],
        },
      ]),
      images: [{ file: files[0] as File, position: 0 }],
    });

    expect(s1).toBe(201);
    expectDefined(product1);

    const { data, status } = await api.products.bulk.patch({
      ids: [product1.id],
      status: "PUBLISHED",
    });

    expect(status).toBe(200);
    expectDefined(data);

    const { data: updated } = await api
      .products({ id: product1.id })
      .get({ query: { locale: LOCALE } });
    expectDefined(updated);
    expect(updated.status).toBe("PUBLISHED");
    expect(updated.variants[0]?.attributeValues.length).toBeGreaterThan(0);
  });
});

afterAll(() => expectNoDrift(testDb));
