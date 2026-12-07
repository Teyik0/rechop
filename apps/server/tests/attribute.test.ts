import { beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { db } from "@spice-world/server/lib/db";
import { attributeRouter } from "@spice-world/server/modules/attributes";
import { categoryRouter } from "@spice-world/server/modules/categories";
import { eq } from "drizzle-orm";

import {
  attributeTable,
  attributeTranslationTable,
  attributeValueTable,
  attributeValueTranslationTable,
  productTable,
} from "../drizzle/schema";
import type * as AttributeModel from "../src/modules/attributes/model";
import { testDb } from "./setup";
import {
  createProductUsingValues,
  createSessionCookie,
  createTestCategory,
  expectDefined,
  LOCALE,
  named,
  runBlocked,
} from "./utils/helper";

const cookie = await createSessionCookie(testDb);
const api = treaty(attributeRouter, { headers: { cookie } });
const publicApi = treaty(attributeRouter);
const query = { locale: LOCALE };
const fr = (text: string) => ({ [LOCALE]: text });
const renamed = (text: string) => ({ update: named(text) });
const valuesOf = (texts: string[]) =>
  texts.map((text) => ({ translations: named(text) }));

const insertValues = async (
  tx: Pick<typeof db, "insert">,
  rows: { attributeId: string; value: string }[],
) => {
  const values = rows.map((row) => ({ ...row, id: Bun.randomUUIDv7() }));
  await tx
    .insert(attributeValueTable)
    .values(values.map(({ id, attributeId }) => ({ id, attributeId })));
  await tx.insert(attributeValueTranslationTable).values(
    values.map(({ id, attributeId, value }) => ({
      attributeValueId: id,
      attributeId,
      locale: LOCALE,
      value,
    })),
  );
  return values.map(({ id }) => id);
};

describe.concurrent("Attribute routes test", () => {
  test.each([
    ["anonymous", 401],
    ["user", 403],
  ] as const)("should refuse writes to %s", async (role, expected) => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 2,
    });
    const [attribute] = category.attributes;
    expectDefined(attribute?.values[0]);
    const client = treaty(attributeRouter, {
      headers:
        role === "user"
          ? { cookie: await createSessionCookie(testDb, "user") }
          : {},
    });
    const list = () =>
      api.attributes.get({ query: { ...query, categoryId: category.id } });
    const before = await list();
    const own = client.attributes({ id: attribute.id });
    const value = client.attributes.values({ id: attribute.values[0].id });
    const results = await Promise.all([
      client.attributes.post({
        translations: named("forbidden"),
        categoryId: category.id,
        values: valuesOf(["abc"]),
      }),
      own.patch({ translations: renamed("forbidden") }),
      own.delete(),
      own.values.post({ translations: named("forbidden") }),
      value.patch({ translations: renamed("forbidden") }),
      value.delete(),
    ]);
    for (const { status } of results) {
      expect(status).toBe(expected);
    }
    expectDefined(before.data);
    expect((await list()).data).toEqual(before.data);
  });

  let testCategory: Awaited<ReturnType<typeof createTestCategory>>;
  let testAttributes: AttributeModel.attributeResult[] = [];

  const createAttribute = async (name: string, values: string[]) => {
    const { data } = await api.attributes.post({
      translations: named(name),
      categoryId: testCategory.id,
      values: valuesOf(values),
    });
    expectDefined(data);
    return data;
  };

  beforeAll(async () => {
    testCategory = await createTestCategory({ testDb, name: "spice" });
    testAttributes = [
      await createAttribute("heat level", ["mild", "medium", "hot"]),
      await createAttribute("origin", ["india", "mexico", "italy"]),
    ];
  });

  test("should refuse to delete values used by variants", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 2,
    });
    const [attribute] = category.attributes;
    const [used, unused] = attribute?.values ?? [];
    expectDefined(attribute);
    expectDefined(used);
    expectDefined(unused);
    const productId = await createProductUsingValues(testDb, category.id, [
      used.id,
    ]);
    const inUse = { status: 409, value: { code: "ATTRIBUTE_VALUE_IN_USE" } };

    const byValue = await api.attributes.values({ id: used.id }).delete();
    expect(byValue.error).toMatchObject(inUse);
    const byAttribute = await api.attributes({ id: attribute.id }).delete();
    expect(byAttribute.error).toMatchObject(inUse);

    const { status } = await api.attributes.values({ id: unused.id }).delete();
    expect(status).toBe(200);

    await testDb.db.delete(productTable).where(eq(productTable.id, productId));
    const freed = await api.attributes({ id: attribute.id }).delete();
    expect(freed.status).toBe(200);
  });

  describe("GET /attributes", () => {
    test("should keep the order of attributes and values after updates", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 2,
        attributeValueCount: 3,
      });
      const list = () =>
        api.attributes.get({ query: { ...query, categoryId: category.id } });
      const before = await list();
      const [first] = before.data ?? [];
      expectDefined(first);
      expectDefined(first.values[0]);
      const ids = before.data?.map(({ id }) => id);
      const valueIds = first.values.map(({ id }) => id);
      expect(ids).toEqual(ids?.toSorted());
      expect(valueIds).toEqual(valueIds.toSorted());

      await api.attributes
        .values({ id: first.values[0].id })
        .patch({ translations: renamed("renamed value") });
      const attribute = api.attributes({ id: first.id });
      const patched = await attribute.patch({
        translations: renamed("renamed attribute"),
      });
      expect(patched.status).toBe(200);
      const after = await list();
      const byId = await attribute.get({ query });

      expect(after.data?.map(({ id }) => id)).toEqual(ids);
      for (const result of [patched.data, byId.data, after.data?.[0]]) {
        expect(result?.values.map(({ id }) => id)).toEqual(valueIds);
      }
    });

    test("should return all attributes in the requested language", async () => {
      const { data, status } = await api.attributes.get({ query });
      expect(status).toBe(200);
      expectDefined(data);
      const [heat] = testAttributes;
      expectDefined(heat);
      expect(data.find(({ id }) => id === heat.id)).toMatchObject({
        name: "heat level",
        category: { id: testCategory.id, name: testCategory.name },
        values: ["mild", "medium", "hot"].map((value) => ({ value })),
      });
      for (const { id } of testAttributes) {
        expect(data.map((attribute) => attribute.id)).toContain(id);
      }
    });

    test("should paginate attributes in a stable order", async () => {
      const category = await createTestCategory({ testDb, attributeCount: 3 });
      const page = { ...query, categoryId: category.id };
      const [all, first, second] = await Promise.all([
        api.attributes.get({ query: page }),
        api.attributes.get({ query: { ...page, take: 2 } }),
        api.attributes.get({ query: { ...page, take: 2, skip: 2 } }),
      ]);
      expect(all.data).toHaveLength(3);
      expect(first.data).toEqual(all.data?.slice(0, 2) ?? null);
      expect(second.data).toEqual(all.data?.slice(2) ?? null);
    });

    test("should return at most 100 attributes by default", async () => {
      const category = await createTestCategory({ testDb });
      const rows = Array.from({ length: 101 }, (_, i) => ({
        id: Bun.randomUUIDv7(),
        name: `attr ${String.fromCharCode(97 + Math.floor(i / 26), 97 + (i % 26))}`,
        categoryId: category.id,
      }));
      await db.transaction(async (tx) => {
        await tx
          .insert(attributeTable)
          .values(rows.map(({ id, categoryId }) => ({ id, categoryId })));
        await tx.insert(attributeTranslationTable).values(
          rows.map(({ id, name, categoryId }) => ({
            attributeId: id,
            categoryId,
            locale: LOCALE,
            name,
          })),
        );
        await insertValues(
          tx,
          rows.map(({ id }) => ({ attributeId: id, value: "abc" })),
        );
      });
      const { data } = await api.attributes.get({
        query: { ...query, categoryId: category.id },
      });
      expect(data).toHaveLength(100);
    });

    test.each([
      { take: 0 },
      { take: 101 },
      { take: 1.5 },
      { skip: -1 },
      { locale: "FR" },
      { locale: "zz" },
    ])("should reject out of bounds query %j", async (bounds) => {
      const { error } = await api.attributes.get({
        query: { ...query, ...bounds } as never,
      });
      expect(error).toMatchObject({ status: 422 });
    });

    test("should require a language", async () => {
      const { status } = await attributeRouter.handle(
        new Request("http://localhost/attributes"),
      );
      expect(status).toBe(422);
    });

    test("should filter attributes by categoryId", async () => {
      const { data: attributes, status } = await api.attributes.get({
        query: { ...query, categoryId: testCategory.id },
      });

      expect(status).toBe(200);
      expectDefined(attributes);
      expect(attributes.length).toBeGreaterThanOrEqual(2);
      for (const attr of attributes) {
        expect(attr.category.id).toBe(testCategory.id);
      }
    });
  });

  describe("GET /attributes/:id", () => {
    test("should return every translation to an admin", async () => {
      const [testAttr] = testAttributes;
      expectDefined(testAttr);
      const { data, status } = await api
        .attributes({ id: testAttr.id })
        .get({ query });

      expect(status).toBe(200);
      expectDefined(data);
      expect(data).toMatchObject({
        id: testAttr.id,
        name: fr("heat level"),
        category: { id: testCategory.id, name: fr(testCategory.name) },
      });
      expect(data.values.length).toBeGreaterThanOrEqual(3);
    });

    test("should resolve the public attribute in the requested language", async () => {
      const [testAttr] = testAttributes;
      expectDefined(testAttr);
      const { data } = await publicApi
        .attributes({ id: testAttr.id })
        .get({ query });
      expect(data).toMatchObject({
        id: testAttr.id,
        name: "heat level",
        category: { id: testCategory.id, name: testCategory.name },
        values: expect.arrayContaining([
          expect.objectContaining({ value: "mild" }),
        ]),
      });
    });

    test.each(["nl", "en"] as const)(
      "should reject the unavailable language %p",
      async (locale) => {
        const [testAttr] = testAttributes;
        expectDefined(testAttr);
        const results = await Promise.all([
          publicApi.attributes.get({ query: { locale } }),
          publicApi.attributes({ id: testAttr.id }).get({ query: { locale } }),
        ]);
        for (const { error } of results) {
          expect(error).toMatchObject({
            status: 404,
            value: { code: "LOCALE_NOT_AVAILABLE" },
          });
        }
      },
    );

    test("should return 404 for non-existent attribute", async () => {
      const { error } = await api
        .attributes({ id: "00000000-0000-0000-0000-000000000000" })
        .get({ query });

      expect(error).toMatchObject({
        status: 404,
        value: { code: "ATTRIBUTE_NOT_FOUND" },
      });
    });

    test("should validate uuid format", async () => {
      const { error } = await api
        .attributes({ id: "not-a-valid-uuid" })
        .get({ query });

      expect(error).toMatchObject({ status: 422 });
    });
  });

  describe("POST /attributes", () => {
    test("should return the same JSON as getById", async () => {
      const category = await createTestCategory({ testDb });
      const headers = { "content-type": "application/json", cookie };
      const created = await attributeRouter.handle(
        new Request("http://localhost/attributes", {
          method: "POST",
          headers,
          body: JSON.stringify({
            translations: named("origin"),
            categoryId: category.id,
            values: valuesOf(["france", "india"]),
          }),
        }),
      );
      expect(created.status).toBe(201);
      const body = (await created.json()) as { id: string };
      const url = `http://localhost/attributes/${body.id}`;
      const get = () =>
        attributeRouter.handle(
          new Request(`${url}?locale=${LOCALE}`, { headers: { cookie } }),
        );
      expect(await (await get()).json()).toEqual(body);
      const patched = await attributeRouter.handle(
        new Request(url, {
          method: "PATCH",
          headers,
          body: JSON.stringify({ translations: renamed("renamed") }),
        }),
      );
      expect(await patched.json()).toEqual(await (await get()).json());
    });

    test("should create a new attribute with values", async () => {
      const values = ["powder", "whole", "flakes"];
      const { data, status } = await api.attributes.post({
        translations: named("form"),
        categoryId: testCategory.id,
        values: valuesOf(values),
      });

      expect(status).toBe(201);
      expectDefined(data);
      expect(data.name).toEqual(fr("form"));
      expect(data.category).toMatchObject({
        id: testCategory.id,
        name: fr(testCategory.name),
      });
      expect(data.values.map(({ value }) => value)).toEqual(values.map(fr));
    });

    test.each([
      [
        "invalid name",
        { translations: named("Invalid Name"), values: valuesOf(["powder"]) },
      ],
      ["empty values", { translations: named("form"), values: [] }],
      [
        "invalid values",
        {
          translations: named("form"),
          values: valuesOf(["Valid", "Invalid Value"]),
        },
      ],
      [
        "long name",
        { translations: named("a".repeat(101)), values: valuesOf(["abc"]) },
      ],
      [
        "long value",
        { translations: named("form"), values: valuesOf(["a".repeat(101)]) },
      ],
      [
        "too many values",
        {
          translations: named("form"),
          values: valuesOf(Array.from({ length: 101 }, (_, i) => `value ${i}`)),
        },
      ],
      [
        "duplicate values in one language",
        { translations: named("form"), values: valuesOf(["abc", "abc"]) },
      ],
      [
        "trailing space",
        { translations: named("form"), values: valuesOf(["abc "]) },
      ],
      [
        "double space",
        { translations: named("form"), values: valuesOf(["abc  def"]) },
      ],
      [
        "division sign",
        { translations: named("÷÷÷"), values: valuesOf(["abc"]) },
      ],
      ["no language", { translations: [], values: valuesOf(["abc"]) }],
      [
        "value without language",
        { translations: named("form"), values: [{ translations: [] }] },
      ],
      [
        "one language twice",
        {
          translations: [...named("form"), ...named("forme")],
          values: valuesOf(["abc"]),
        },
      ],
    ] satisfies [string, Omit<AttributeModel.postBody, "categoryId">][])(
      "should reject out of bounds input: %s",
      async (_, body) => {
        const { error } = await api.attributes.post({
          ...body,
          categoryId: testCategory.id,
        });

        expect(error).toMatchObject({ status: 422 });
      },
    );

    test("should reject a language not added to the shop", async () => {
      const { error } = await api.attributes.post({
        translations: [...named("form"), { locale: "nl", name: "form" }],
        categoryId: testCategory.id,
        values: valuesOf(["abc"]),
      });

      expect(error).toMatchObject({
        status: 404,
        value: { code: "LOCALE_NOT_FOUND" },
      });
    });

    test("should accept values at the bounds", async () => {
      const category = await createTestCategory({ testDb });
      const values = Array.from({ length: 100 }, (_, i) => `cœur ${i}`);
      const { data, status } = await api.attributes.post({
        translations: named("œ".repeat(100)),
        categoryId: category.id,
        values: valuesOf(values),
      });

      expect(status).toBe(201);
      expect(data?.values.map(({ value }) => value)).toEqual(values.map(fr));
    });

    test("should reject non-existent category ID", async () => {
      const { error } = await api.attributes.post({
        translations: named("form"),
        categoryId: "00000000-0000-0000-0000-000000000000",
        values: valuesOf(["powder"]),
      });

      expect(error).toMatchObject({
        status: 400,
        value: { code: "ATTRIBUTE_CATEGORY_NOT_FOUND" },
      });
    });
  });

  test("should reject an attribute name already used in its category", async () => {
    const category = await createTestCategory({ testDb, attributeCount: 2 });
    const [taken, other] = category.attributes;
    expectDefined(taken);
    expectDefined(other);
    const conflict = {
      status: 409,
      value: { code: "ATTRIBUTE_NAME_ALREADY_EXISTS" },
    };

    const [created, retitled] = await Promise.all([
      api.attributes.post({
        translations: named(taken.name),
        categoryId: category.id,
        values: valuesOf(["sample"]),
      }),
      api
        .attributes({ id: other.id })
        .patch({ translations: renamed(taken.name) }),
    ]);

    expect(created.error).toMatchObject(conflict);
    expect(retitled.error).toMatchObject(conflict);
    expect(
      await db
        .select({
          id: attributeTranslationTable.attributeId,
          name: attributeTranslationTable.name,
        })
        .from(attributeTranslationTable)
        .where(eq(attributeTranslationTable.categoryId, category.id))
        .orderBy(attributeTranslationTable.attributeId),
    ).toEqual(
      [taken, other]
        .map(({ id, name }) => ({ id, name }))
        .toSorted((a, b) => a.id.localeCompare(b.id)),
    );
  });

  describe("PATCH /attributes/:id", () => {
    test("should return values committed while waiting for the attribute lock", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
        attributeValueCount: 1,
      });
      const [attribute] = category.attributes;
      expectDefined(attribute);
      const route = api.attributes({ id: attribute.id });
      const { data } = await runBlocked(
        testDb,
        (tx) =>
          tx
            .select()
            .from(attributeTable)
            .where(eq(attributeTable.id, attribute.id))
            .for("update"),
        () => route.patch({ translations: renamed("renamed") }),
        (tx) =>
          insertValues(tx, [{ attributeId: attribute.id, value: "brand new" }]),
      );
      expectDefined(data);
      expect(data.values).toHaveLength(2);
      expect((await route.get({ query })).data).toEqual(data);
    });

    test("should preserve category and values when renaming an attribute", async () => {
      const attribute = await createAttribute("aroma", ["smoky"]);

      const { data, status } = await api
        .attributes({ id: attribute.id })
        .patch({ translations: renamed("fragrance") });

      expect(status).toBe(200);
      expectDefined(data);
      expect(data).toEqual({
        ...attribute,
        name: fr("fragrance"),
        updatedAt: expect.any(Date),
      });
      expect(
        (await api.attributes({ id: attribute.id }).get({ query })).data,
      ).toEqual(data);
    });

    test("should refuse to remove the enabled language", async () => {
      const attribute = await createAttribute("bitterness", ["low"]);
      const { error } = await api
        .attributes({ id: attribute.id })
        .patch({ translations: { delete: [LOCALE] } });

      expect(error).toMatchObject({
        status: 409,
        value: { code: "TRANSLATION_REQUIRED" },
      });
      expect(
        (await api.attributes({ id: attribute.id }).get({ query })).data,
      ).toEqual(attribute);
    });

    test("should reject invalid attribute names", async () => {
      const [testAttr] = testAttributes;
      expectDefined(testAttr);

      const { error } = await api
        .attributes({ id: testAttr.id })
        .patch({ translations: renamed("Invalid Name") });

      expect(error).toMatchObject({ status: 422 });
    });

    test("should return 404 for non-existent attribute", async () => {
      const { error } = await api
        .attributes({ id: "00000000-0000-0000-0000-000000000000" })
        .patch({ translations: renamed("texture") });

      expect(error).toMatchObject({
        status: 404,
        value: { code: "ATTRIBUTE_NOT_FOUND" },
      });
    });

    test("should refuse to create a language the attribute already has", async () => {
      const attribute = await createAttribute("pungency", ["sharp"]);
      const { error } = await api
        .attributes({ id: attribute.id })
        .patch({ translations: { create: named("piquant") } });

      expect(error).toMatchObject({
        status: 409,
        value: {
          code: "TRANSLATION_ALREADY_EXISTS",
          detail: `This attribute already has a "${LOCALE}" translation. Send it under update to change it.`,
        },
      });
    });

    test.each([
      ["update", { update: [{ locale: "de", name: "scharf" }] }],
      ["delete", { delete: ["de"] }],
    ] satisfies [string, AttributeModel.patchBody["translations"]][])(
      "should refuse to %s a language the attribute does not have",
      async (operation, translations) => {
        const attribute = await createAttribute(`texture ${operation}`, [
          "rough",
        ]);
        const { error } = await api
          .attributes({ id: attribute.id })
          .patch({ translations });

        expect(error).toMatchObject({
          status: 404,
          value: {
            code: "TRANSLATION_NOT_FOUND",
            detail:
              'This attribute has no "de" translation to update or delete. Send it under create to add it.',
          },
        });
      },
    );

    test("should refuse one language in two operations", async () => {
      const [testAttr] = testAttributes;
      expectDefined(testAttr);
      const { error } = await api.attributes({ id: testAttr.id }).patch({
        translations: { update: named("heat level"), delete: [LOCALE] },
      });

      expect(error).toMatchObject({
        status: 422,
        value: { property: "/translations" },
      });
    });
  });

  describe("DELETE /attributes/:id", () => {
    test("should delete an attribute and its values", async () => {
      const tempAttr = await createAttribute("temporary", ["value"]);

      const { data, status } = await api
        .attributes({ id: tempAttr.id })
        .delete();

      expect(status).toBe(200);
      expect(data).toBe("OK");
      expect(
        await db.query.attribute.findFirst({ where: { id: tempAttr.id } }),
      ).toBeUndefined();
      expect(
        await db.$count(
          attributeValueTable,
          eq(attributeValueTable.attributeId, tempAttr.id),
        ),
      ).toBe(0);
      expect(
        await db.$count(
          attributeValueTranslationTable,
          eq(attributeValueTranslationTable.attributeId, tempAttr.id),
        ),
      ).toBe(0);
    });

    test("should return 404 for non-existent attribute", async () => {
      const { error } = await api
        .attributes({ id: "00000000-0000-0000-0000-000000000000" })
        .delete();

      expect(error).toMatchObject({ status: 404 });
    });
  });

  describe("POST /attributes/:id/values", () => {
    test("should create a new attribute value", async () => {
      const [, testAttr] = testAttributes;
      expectDefined(testAttr);

      const { data, status } = await api
        .attributes({ id: testAttr.id })
        .values.post({ translations: named("france") });

      expect(status).toBe(201);
      expect(data).toMatchObject({
        value: fr("france"),
        attributeId: testAttr.id,
      });
    });

    test("should reject a value already used in its attribute", async () => {
      const attribute = await createAttribute("grind", ["fine", "coarse"]);

      const { error } = await api
        .attributes({ id: attribute.id })
        .values.post({ translations: named("fine") });

      expect(error).toMatchObject({
        status: 409,
        value: { code: "ATTRIBUTE_VALUE_ALREADY_EXISTS" },
      });
    });

    test("should reject invalid value names", async () => {
      const [, testAttr] = testAttributes;
      expectDefined(testAttr);

      const { error } = await api
        .attributes({ id: testAttr.id })
        .values.post({ translations: named("Invalid Value") });

      expect(error).toMatchObject({ status: 422 });
    });

    test("should return 400 for non-existent attribute", async () => {
      const { error } = await api
        .attributes({ id: "00000000-0000-0000-0000-000000000000" })
        .values.post({ translations: named("france") });

      expect(error).toMatchObject({
        status: 400,
        value: {
          code: "ATTRIBUTE_VALUE_ATTRIBUTE_NOT_FOUND",
          detail: "The selected attribute does not exist",
        },
      });
    });
  });

  describe("PATCH /attributes/values/:id", () => {
    test("should update an attribute value", async () => {
      const testAttr = await createAttribute("example", ["sample"]);
      const [testValue] = testAttr.values;
      expectDefined(testValue);

      const { data, status } = await api.attributes
        .values({ id: testValue.id })
        .patch({ translations: renamed("extreme") });

      expect(status).toBe(200);
      expect(data).toEqual({
        ...testValue,
        value: fr("extreme"),
        updatedAt: expect.any(Date),
      });
    });

    test("should swap two values through a free label", async () => {
      const attribute = await createAttribute("heat", ["warm", "cold"]);
      const [warm, cold] = attribute.values;
      expectDefined(warm);
      expectDefined(cold);
      const conflict = await api.attributes
        .values({ id: warm.id })
        .patch({ translations: renamed("cold") });
      expect(conflict.error).toMatchObject({
        status: 409,
        value: { code: "ATTRIBUTE_VALUE_ALREADY_EXISTS" },
      });
      const rename = (id: string, name: string) =>
        api.attributes.values({ id }).patch({ translations: renamed(name) });
      expect((await rename(warm.id, "tepid")).status).toBe(200);
      expect((await rename(cold.id, "warm")).status).toBe(200);
      expect((await rename(warm.id, "cold")).status).toBe(200);
      const { data } = await api
        .attributes({ id: attribute.id })
        .get({ query });
      expect(data?.values.map(({ value }) => value)).toEqual([
        fr("cold"),
        fr("warm"),
      ]);
    });

    test("should refuse to remove the enabled language", async () => {
      const attribute = await createAttribute("sweetness", ["mellow"]);
      const [value] = attribute.values;
      expectDefined(value);
      const { error } = await api.attributes
        .values({ id: value.id })
        .patch({ translations: { delete: [LOCALE] } });

      expect(error).toMatchObject({
        status: 409,
        value: { code: "TRANSLATION_REQUIRED" },
      });
    });

    test("should refuse to create a language the value already has", async () => {
      const attribute = await createAttribute("acidity", ["tart"]);
      const [value] = attribute.values;
      expectDefined(value);
      const { error } = await api.attributes
        .values({ id: value.id })
        .patch({ translations: { create: named("acide") } });

      expect(error).toMatchObject({
        status: 409,
        value: {
          code: "TRANSLATION_ALREADY_EXISTS",
          detail: `This attribute value already has a "${LOCALE}" translation. Send it under update to change it.`,
        },
      });
    });

    test.each([
      ["update", { update: [{ locale: "de", name: "sauer" }] }],
      ["delete", { delete: ["de"] }],
    ] satisfies [string, AttributeModel.patchBody["translations"]][])(
      "should refuse to %s a language the value does not have",
      async (operation, translations) => {
        const attribute = await createAttribute(`tang ${operation}`, ["zesty"]);
        const [value] = attribute.values;
        expectDefined(value);
        const { error } = await api.attributes
          .values({ id: value.id })
          .patch({ translations });

        expect(error).toMatchObject({
          status: 404,
          value: {
            code: "TRANSLATION_NOT_FOUND",
            detail:
              'This attribute value has no "de" translation to update or delete. Send it under create to add it.',
          },
        });
      },
    );

    test("should reject invalid value names", async () => {
      const [testAttr] = testAttributes;
      const [testValue] = testAttr?.values ?? [];
      expectDefined(testValue);

      const { error } = await api.attributes
        .values({ id: testValue.id })
        .patch({ translations: renamed("Invalid Value") });

      expect(error).toMatchObject({ status: 422 });
    });

    test("should return 404 for non-existent value", async () => {
      const { error } = await api.attributes
        .values({ id: "00000000-0000-0000-0000-000000000000" })
        .patch({ translations: renamed("extreme") });

      expect(error).toMatchObject({
        status: 404,
        value: { code: "ATTRIBUTE_VALUE_NOT_FOUND" },
      });
    });
  });

  describe("DELETE /attributes/values/:id", () => {
    test("should reject deleting the last value", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
        attributeValueCount: 1,
      });
      const [attribute] = category.attributes;
      expectDefined(attribute);
      const [value] = attribute.values;
      expectDefined(value);

      const result = await api.attributes.values({ id: value.id }).delete();
      expect(result.error).toMatchObject({
        status: 400,
        value: { code: "ATTRIBUTE_VALUE_LAST_VALUE" },
      });
      expect(
        await db.$count(
          attributeValueTable,
          eq(attributeValueTable.attributeId, attribute.id),
        ),
      ).toBe(1);
    });

    test("should keep one value when two values are deleted concurrently", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
        attributeValueCount: 2,
      });
      const [attribute] = category.attributes;
      expectDefined(attribute);

      const results = await Promise.all(
        attribute.values.map(({ id }) =>
          api.attributes.values({ id }).delete(),
        ),
      );
      expect(results.map((result) => result.status).sort()).toEqual([200, 400]);
      expect(
        await db.$count(
          attributeValueTable,
          eq(attributeValueTable.attributeId, attribute.id),
        ),
      ).toBe(1);
    });

    test("should return not found for the second concurrent deletion of the same value", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
        attributeValueCount: 2,
      });
      const [attribute] = category.attributes;
      expectDefined(attribute);
      const [value] = attribute.values;
      expectDefined(value);

      const results = await Promise.all([
        api.attributes.values({ id: value.id }).delete(),
        api.attributes.values({ id: value.id }).delete(),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([200, 404]);
      expect(
        await db.$count(
          attributeValueTable,
          eq(attributeValueTable.attributeId, attribute.id),
        ),
      ).toBe(1);
    });

    test("should serialize category and value deletions on the same attribute", async () => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
        attributeValueCount: 2,
      });
      const [attribute] = category.attributes;
      expectDefined(attribute);

      const [first, second] = attribute.values;
      expectDefined(first);
      expectDefined(second);

      const categoriesApi = treaty(categoryRouter, { headers: { cookie } });

      const results = await Promise.all([
        api.attributes.values({ id: first.id }).delete(),
        categoriesApi.categories({ id: category.id }).patch({
          attributes: {
            update: [{ id: attribute.id, values: { delete: [second.id] } }],
          },
        }),
      ]);
      expect(results.map((result) => result.status).sort()).toEqual([200, 400]);
      expect(
        results.find((result) => result.status === 400)?.error,
      ).toMatchObject({
        status: 400,
        value: { code: "ATTRIBUTE_VALUE_LAST_VALUE" },
      });
      expect(
        await db.$count(
          attributeValueTable,
          eq(attributeValueTable.attributeId, attribute.id),
        ),
      ).toBe(1);
    });

    test("should delete an attribute value and its translations", async () => {
      const [, testAttr] = testAttributes;
      expectDefined(testAttr);
      const [id] = await db.transaction((tx) =>
        insertValues(tx, [{ attributeId: testAttr.id, value: "temporary" }]),
      );
      expectDefined(id);

      const { status } = await api.attributes.values({ id }).delete();

      expect(status).toBe(200);
      expect(
        await db.query.attributeValue.findFirst({ where: { id } }),
      ).toBeUndefined();
      expect(
        await db.$count(
          attributeValueTranslationTable,
          eq(attributeValueTranslationTable.attributeValueId, id),
        ),
      ).toBe(0);
    });

    test("should return 404 for non-existent value", async () => {
      const { error } = await api.attributes
        .values({ id: "00000000-0000-0000-0000-000000000000" })
        .delete();

      expect(error).toMatchObject({ status: 404 });
    });
  });
});
