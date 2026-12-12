import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { collectionRouter } from "@rechop/server/modules/collections";
import { productsRouter } from "@rechop/server/modules/products";

import { localeTable } from "../../drizzle/schema";
import { priced, testDb } from "../setup";
import {
  createSessionCookie,
  createTestCategory,
  createTestProducts,
  expectDefined,
  expectNoDrift,
  expectSingle,
  file,
  LOCALE,
  mockUtapi,
  named,
  ownStock,
  randomLowerString,
  translated,
} from "../utils/helper";

const OFFLINE = "de" as const;

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const api = treaty(productsRouter, { headers });
const collectionsApi = treaty(collectionRouter, { headers });

beforeAll(async () => {
  await testDb.db
    .insert(localeTable)
    .values({ code: OFFLINE, searchConfig: "german" });
});

const read = async (id: string) => {
  const { data } = await api
    .products({ id })
    .get({ query: { locale: LOCALE } });
  expectSingle(data);
  if (!("translations" in data)) {
    throw new Error("Expected the admin view of the product");
  }
  return data;
};

const german = (name: string) => ({
  create: [
    {
      locale: OFFLINE,
      name: `de ${name}`,
      description: `Beschreibung ${name}`,
    },
  ],
});

const collection = async () => {
  const { data } = await collectionsApi.collections.post({
    handle: `bulk-${randomLowerString(10)}`,
    translations: named(`bulk ${randomLowerString(8)}`),
  });
  expectDefined(data);
  return data;
};

describe.concurrent("PATCH /products/bulk - Integration Tests", () => {
  it("reports the product listings to refetch only when it succeeds", async () => {
    const [product] = await createTestProducts(testDb, 1, "DRAFT");
    expectDefined(product);

    const updated = await api.products.bulk.patch({
      products: [
        { id: product.id, version: product.version, status: "ARCHIVED" },
      ],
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
      products: [{ id: Bun.randomUUIDv7(), version: 1, status: "ARCHIVED" }],
    });
    expect(missing.status).toBe(422);
    expect(missing.response.headers.get("x-furin-queries")).toBeNull();
  });

  it("should bulk update status without affecting variants", async () => {
    const category = await createTestCategory({ testDb, attributeCount: 1 });
    const { data: product, status: created } = await api.products.post({
      translations: translated(
        `bulk status test ${randomLowerString(6)}`,
        "Test product 1",
      ),
      categoryId: category.id,
      status: "DRAFT",
      ...ownStock([
        {
          prices: priced(1000),
          sku: `BULK-STATUS-${randomLowerString(6)}`,
          inventory: { quantity: 10 },
          attributeValueIds: [category.attributes[0]?.values[0]?.id as string],
        },
      ]),
      images: [
        { file: file(`${import.meta.dir}/../public/cumin.webp`), position: 0 },
      ],
    });
    expect(created).toBe(201);
    expectDefined(product);

    const { status } = await api.products.bulk.patch({
      products: [
        { id: product.id, version: product.version, status: "PUBLISHED" },
      ],
    });
    expect(status).toBe(200);
    const updated = await read(product.id);
    expect(updated.status).toBe("PUBLISHED");
    expect(updated.variants[0]?.attributeValues.length).toBeGreaterThan(0);
  });

  it("translates many products into an offline language in one call", async () => {
    const products = await createTestProducts(testDb, 3, "DRAFT");
    const { data, status } = await api.products.bulk.patch({
      products: products.map(({ id, version, name }) => ({
        id,
        version,
        translations: german(name),
      })),
    });
    expect(status).toBe(200);
    expect(data).toEqual({
      count: 3,
      products: products.map(({ id, version }) => ({
        id,
        version: version + 1,
      })),
    });
    const saved = await Promise.all(products.map(({ id }) => read(id)));
    expect(saved.map(({ translations }) => translations)).toEqual(
      products.map((product) => ({
        [LOCALE]: {
          name: product.name,
          slug: product.slug,
          description: product.description,
        },
        [OFFLINE]: {
          name: `de ${product.name}`,
          slug: `de-${product.name.replaceAll(" ", "-")}`,
          description: `Beschreibung ${product.name}`,
        },
      })),
    );
  });

  it("lists only the products still missing a language", async () => {
    const [done, left] = await createTestProducts(testDb, 2, "DRAFT");
    expectDefined(done);
    expectDefined(left);
    await api.products.bulk.patch({
      products: [
        {
          id: done.id,
          version: done.version,
          translations: german(done.name),
        },
      ],
    });
    const { data } = await api.products.get({
      query: { locale: LOCALE, untranslated: OFFLINE, take: 100 },
    });
    expectDefined(data);
    const ids = data.map((product) => product.id);
    expect(ids).toContain(left.id);
    expect(ids).not.toContain(done.id);
    expect(data.find((product) => product.id === left.id)).toMatchObject({
      name: left.name,
      description: left.description,
      version: left.version,
    });
  });

  it("edits one field of an existing translation and keeps the old link", async () => {
    const [product] = await createTestProducts(testDb, 1, "DRAFT");
    expectDefined(product);
    const name = `renamed ${randomLowerString(8)}`;
    const { status } = await api.products.bulk.patch({
      products: [
        {
          id: product.id,
          version: product.version,
          translations: { update: [{ locale: LOCALE, name }] },
        },
      ],
    });
    expect(status).toBe(200);
    expect((await read(product.id)).translations[LOCALE]).toEqual({
      name,
      slug: name.replaceAll(" ", "-"),
      description: product.description,
    });
    const { data: moved } = await api.products
      .slug({ slug: product.slug })
      .get({ query: { locale: LOCALE } });
    expect(moved?.id).toBe(product.id);
  });

  it("reports every problem of the batch, product by product, and saves nothing", async () => {
    const [ok, existing, unknown, twinA, twinB, taken, owner] =
      await createTestProducts(testDb, 7, "DRAFT");
    expectDefined(ok);
    expectDefined(existing);
    expectDefined(unknown);
    expectDefined(twinA);
    expectDefined(twinB);
    expectDefined(taken);
    expectDefined(owner);
    const twin = `twin ${randomLowerString(8)}`;
    const { error } = await api.products.bulk.patch({
      products: [
        { id: ok.id, version: ok.version, translations: german(ok.name) },
        {
          id: existing.id,
          version: existing.version,
          translations: {
            create: [
              {
                locale: LOCALE,
                name: `again ${randomLowerString(8)}`,
                description: "again",
              },
            ],
          },
        },
        {
          id: unknown.id,
          version: unknown.version,
          translations: {
            create: [{ locale: "nl", name: "nope", description: "nope" }],
          },
        },
        {
          id: twinA.id,
          version: twinA.version,
          translations: {
            create: [{ locale: OFFLINE, name: twin, description: "a" }],
          },
        },
        {
          id: twinB.id,
          version: twinB.version,
          translations: {
            create: [{ locale: OFFLINE, name: twin, description: "b" }],
          },
        },
        {
          id: taken.id,
          version: taken.version,
          translations: { update: [{ locale: LOCALE, name: owner.name }] },
        },
      ],
    });
    expectDefined(error);
    expect(error.status).toBe(422);
    expect(error.value).toMatchObject({
      code: "BULK_PRODUCTS_REJECTED",
      detail: expect.stringContaining("Nothing was saved: 5 products"),
    });
    const problems = (
      error.value as {
        details: { products: { id: string; code: string; detail: string }[] };
      }
    ).details.products;
    expect(
      problems
        .map(({ id, code }) => ({ id, code }))
        .toSorted((a, b) => a.id.localeCompare(b.id)),
    ).toEqual(
      [
        { id: existing.id, code: "TRANSLATION_ALREADY_EXISTS" },
        { id: unknown.id, code: "TRANSLATION_LOCALE_NOT_FOUND" },
        { id: twinA.id, code: "PRODUCT_NAME_ALREADY_EXISTS" },
        { id: twinB.id, code: "PRODUCT_NAME_ALREADY_EXISTS" },
        { id: taken.id, code: "PRODUCT_NAME_ALREADY_EXISTS" },
      ].toSorted((a, b) => a.id.localeCompare(b.id)),
    );
    expect(problems.find(({ id }) => id === taken.id)?.detail).toContain(
      owner.id,
    );
    expect(problems.find(({ id }) => id === existing.id)?.detail).toBe(
      `This product already has a "${LOCALE}" translation. Send it under update to change it.`,
    );
    expect(problems.find(({ id }) => id === twinA.id)?.detail).toContain(
      twinB.id,
    );
    expect(Object.keys((await read(ok.id)).translations)).toEqual([LOCALE]);
  });

  it("reports an edit of a missing language and the removal of an enabled one, product by product", async () => {
    const [updated, deleted, required] = await createTestProducts(
      testDb,
      3,
      "DRAFT",
    );
    expectDefined(updated);
    expectDefined(deleted);
    expectDefined(required);
    const { error } = await api.products.bulk.patch({
      products: [
        {
          id: updated.id,
          version: updated.version,
          translations: {
            update: [{ locale: OFFLINE, description: "neu" }],
          },
        },
        {
          id: deleted.id,
          version: deleted.version,
          translations: { delete: [OFFLINE] },
        },
        {
          id: required.id,
          version: required.version,
          translations: { delete: [LOCALE] },
        },
      ],
    });
    expect(error).toMatchObject({
      status: 422,
      value: {
        code: "BULK_PRODUCTS_REJECTED",
        details: {
          products: expect.arrayContaining([
            {
              id: updated.id,
              name: updated.name,
              code: "TRANSLATION_NOT_FOUND",
              detail: `This product has no "${OFFLINE}" translation to update or delete. Send it under create to add it.`,
            },
            {
              id: deleted.id,
              name: deleted.name,
              code: "TRANSLATION_NOT_FOUND",
              detail: `This product has no "${OFFLINE}" translation to update or delete. Send it under create to add it.`,
            },
            expect.objectContaining({
              id: required.id,
              code: "TRANSLATION_REQUIRED",
            }),
          ]),
        },
      },
    });
    const saved = await Promise.all(
      [updated, deleted, required].map(({ id }) => read(id)),
    );
    expect(saved.map(({ version }) => version)).toEqual(
      [updated, deleted, required].map(({ version }) => version),
    );
  });

  it("removes an offline language from many products in one call", async () => {
    const products = await createTestProducts(testDb, 2, "DRAFT");
    const { status } = await api.products.bulk.patch({
      products: products.map(({ id, version, name }) => ({
        id,
        version,
        translations: german(name),
      })),
    });
    expect(status).toBe(200);
    const { data, status: removed } = await api.products.bulk.patch({
      products: products.map(({ id, version }) => ({
        id,
        version: version + 1,
        translations: { delete: [OFFLINE] },
      })),
    });
    expect(removed).toBe(200);
    expectDefined(data);
    const saved = await Promise.all(products.map(({ id }) => read(id)));
    expect(saved.map(({ translations }) => Object.keys(translations))).toEqual(
      products.map(() => [LOCALE]),
    );
  });

  it("lets two products of the batch swap names", async () => {
    const [first, second] = await createTestProducts(testDb, 2, "DRAFT");
    expectDefined(first);
    expectDefined(second);
    const { status } = await api.products.bulk.patch({
      products: [
        {
          id: first.id,
          version: first.version,
          translations: {
            update: [{ locale: LOCALE, name: `${first.name} old` }],
          },
        },
        {
          id: second.id,
          version: second.version,
          translations: { update: [{ locale: LOCALE, name: first.name }] },
        },
      ],
    });
    expect(status).toBe(200);
    expect((await read(second.id)).translations[LOCALE]?.name).toBe(first.name);
  });

  it("adds and removes each product's own collections", async () => {
    const [first, second] = await createTestProducts(testDb, 2, "DRAFT");
    expectDefined(first);
    expectDefined(second);
    const [spring, summer] = await Promise.all([collection(), collection()]);
    const { status } = await api.products.bulk.patch({
      products: [
        {
          id: first.id,
          version: first.version,
          collections: { add: [spring.id, summer.id] },
        },
        {
          id: second.id,
          version: second.version,
          collections: { add: [summer.id] },
        },
      ],
    });
    expect(status).toBe(200);
    expect((await read(first.id)).collectionIds.toSorted()).toEqual(
      [spring.id, summer.id].toSorted(),
    );
    expect((await read(second.id)).collectionIds).toEqual([summer.id]);
    const { data: ordered } = await collectionsApi
      .collections({ id: summer.id })
      .get();
    expect(ordered?.productIds).toEqual([first.id, second.id]);

    const { status: cleared } = await api.products.bulk.patch({
      products: [
        {
          id: first.id,
          version: first.version + 1,
          collections: { remove: [summer.id] },
        },
      ],
    });
    expect(cleared).toBe(200);
    expect((await read(first.id)).collectionIds).toEqual([spring.id]);
  });

  it("names the unknown collection of the product that asked for it", async () => {
    const [product] = await createTestProducts(testDb, 1, "DRAFT");
    expectDefined(product);
    const absent = Bun.randomUUIDv7();
    const { error } = await api.products.bulk.patch({
      products: [
        {
          id: product.id,
          version: product.version,
          collections: { add: [absent] },
        },
      ],
    });
    expect(error?.value).toMatchObject({
      code: "BULK_PRODUCTS_REJECTED",
      details: {
        products: [
          {
            id: product.id,
            name: product.name,
            code: "PRODUCT_COLLECTION_NOT_FOUND",
            detail: expect.stringContaining(absent),
          },
        ],
      },
    });
  });
});

afterAll(() => expectNoDrift(testDb));
