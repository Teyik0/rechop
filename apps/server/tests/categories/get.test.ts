import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { categoryRouter } from "@rechop/server/modules/categories";
import { storeRouter } from "@rechop/server/modules/stores";

import { spiceWorldStoreId, testDb } from "../setup";
import {
  createTestCategory,
  expectDefined,
  file,
  LOCALE,
  named,
  randomLowerString,
} from "../utils/helper";
import { api, filePath1 } from "./setup";

const shop = treaty(storeRouter).stores({ storeId: spiceWorldStoreId });

describe.concurrent("category GET", () => {
  test("should filter and paginate categories", async () => {
    const name = "filtered category";
    const category = await createTestCategory({
      testDb,
      name,
      attributeCount: 1,
      attributeValueCount: 1,
    });
    const { data, status } = await api.categories.get({
      query: { locale: LOCALE, name: "FILTERED CATEGORY", take: 1, skip: 0 },
    });
    expect(status).toBe(200);
    expectDefined(data);
    expect(data).toHaveLength(1);
    expect(data[0]).toMatchObject({
      id: category.id,
      name,
      attributes: [{ id: category.attributes[0]?.id }],
    });
    expect(data[0]).not.toHaveProperty("imageId");
    const next = await api.categories.get({
      query: { locale: LOCALE, name, take: 1, skip: 1 },
    });
    expect(next.status).toBe(200);
    expect(next.data).toEqual([]);
  });

  test("should keep pages stable after a patch", async () => {
    const prefix = `page ${randomLowerString()}`;
    const names = ["d", "b", "a", "c"].map((suffix) => `${prefix} ${suffix}`);
    const created = await Promise.all(
      names.map((name) => createTestCategory({ testDb, name })),
    );
    const first = await api.categories.get({
      query: { locale: LOCALE, name: prefix, take: 2 },
    });
    expectDefined(first.data?.[0]);
    const patched = await api.categories({ id: first.data[0].id }).patch(
      {
        attributes: {
          create: [
            {
              translations: named("origin"),
              values: [{ translations: named("abc") }],
            },
          ],
        },
      },
      { headers: { "x-version": first.data[0].version } },
    );
    expect(patched.status).toBe(200);
    const second = await api.categories.get({
      query: { locale: LOCALE, name: prefix, take: 2, skip: 2 },
    });
    expect([...first.data, ...(second.data ?? [])].map(({ id }) => id)).toEqual(
      created.map(({ id }) => id).toSorted(),
    );
  });

  test("should keep the order of attributes and values after a patch", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 2,
      attributeValueCount: 3,
    });
    const route = api.categories({ id: category.id });
    const before = await route.get({ query: { locale: LOCALE } });
    const [first] = before.data?.attributes ?? [];
    expectDefined(first?.values[0]);
    const ids = before.data?.attributes.map(({ id }) => id);
    const valueIds = first.values.map(({ id }) => id);
    expect(ids).toEqual(ids?.toSorted());
    expect(valueIds).toEqual(valueIds.toSorted());

    const patched = await route.patch(
      {
        attributes: {
          update: [
            {
              id: first.id,
              translations: { update: named("renamed attribute") },
            },
          ],
        },
        values: {
          update: [
            {
              id: first.values[0].id,
              translations: { update: named("renamed value") },
            },
          ],
        },
      },
      { headers: { "x-version": category.version } },
    );
    expect(patched.status).toBe(200);
    const after = await route.get({ query: { locale: LOCALE } });
    for (const result of [patched.data, after.data]) {
      expect(result?.attributes.map(({ id }) => id)).toEqual(ids);
      expect(result?.attributes[0]?.values.map(({ id }) => id)).toEqual(
        valueIds,
      );
    }
  });

  test("should resolve the public category in the requested language", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 1,
    });
    const [attribute] = category.attributes;
    expectDefined(attribute);
    const { data, status } = await shop
      .categories({ id: category.id })
      .get({ query: { locale: LOCALE } });
    expect(status).toBe(200);
    expect(data).toMatchObject({
      id: category.id,
      name: category.name,
      attributes: [
        {
          id: attribute.id,
          name: attribute.name,
          values: [{ value: attribute.values[0]?.value }],
        },
      ],
    });
  });

  test("should return every translation to an admin", async () => {
    const category = await createTestCategory({ testDb });
    const { data } = await api.categories({ id: category.id }).get();
    expect(data).toMatchObject({ name: { [LOCALE]: category.name } });
  });

  test.each(["nl", "de"] as const)(
    "should reject the unavailable language %p",
    async (locale) => {
      const category = await createTestCategory({ testDb });
      const [list, one] = await Promise.all([
        api.categories.get({ query: { locale } }),
        shop.categories({ id: category.id }).get({ query: { locale } }),
      ]);
      expect(list.error).toMatchObject({
        status: 404,
        value: { code: "LOCALE_NOT_AVAILABLE" },
      });
      expect(one.error).toMatchObject({
        status: 404,
        value: { code: "STORE_LOCALE_NOT_SERVED" },
      });
    },
  );

  test.each(["%", "_", "\\"])("should search %p literally", async (name) => {
    await createTestCategory({ testDb });
    const { data, status } = await api.categories.get({
      query: { locale: LOCALE, name },
    });
    expect(status).toBe(200);
    expect(data).toEqual([]);
  });

  test.each([
    "",
    "name=epices",
    "locale=fr&name=%00",
    `locale=fr&name=${"a".repeat(101)}`,
    "locale=fr&skip=99999999999999999999",
    "locale=fr&skip=-1",
    "locale=fr&take=1.5",
    "locale=fr&take=0",
    "locale=fr&take=101",
  ])("should reject the query %s", async (query) => {
    const { status } = await categoryRouter.handle(`/categories?${query}`);
    expect(status).toBe(422);
  });

  test("should return 404 for a non-existent category", async () => {
    const result = await api
      .categories({ id: "00000000-0000-0000-0000-000000000000" })
      .get({ query: { locale: LOCALE } });
    expect(result.error).toMatchObject({
      status: 404,
      value: { code: "CATEGORY_NOT_FOUND", detail: "Category not found" },
    });
  });

  test("should return one category", async () => {
    const name = "test category for get";

    const { data: createdCategory, status: postStatus } =
      await api.categories.post({
        translations: named(name),
        file: file(filePath1),
      });

    expect(postStatus).toBe(201);
    expectDefined(createdCategory);

    const { data, status, error } = await api
      .categories({ id: createdCategory.id })
      .get({ query: { locale: LOCALE } });

    expect(error).toBeNull();
    expect(status).toBe(200);
    expectDefined(data);
    expect(data).toHaveProperty("id", createdCategory.id);
    expect(data).toHaveProperty("name", createdCategory.name);
    expect(data).not.toHaveProperty("imageId");
    expect(data.image.id).toBe(createdCategory.image.id);
  });

  test("should return the product count", async () => {
    const { data: createdCategory, status: postStatus } =
      await api.categories.post({
        translations: named("created category to count"),
        file: file(filePath1),
      });

    expect(postStatus).toBe(201);
    expectDefined(createdCategory);

    const { data, status } = await api.categories.count.get();

    expect(status).toBe(200);
    expectDefined(data);
    expect(data).toBeGreaterThanOrEqual(1);
  });
});
