import { describe, expect, test } from "bun:test";

import { db } from "@spice-world/server/lib/db";
import { and, eq, inArray } from "drizzle-orm";

import {
  attributeValueTable,
  attributeValueTranslationTable,
  categoryTranslationTable,
  imageDeletionTable,
} from "../../drizzle/schema";
import type * as CategoryModel from "../../src/modules/categories/model";
import { testDb } from "../setup";
import {
  createProductUsingValues,
  createTestCategory,
  expectDefined,
  file,
  LOCALE,
  named,
  runBlocked,
} from "../utils/helper";
import {
  api,
  expectDeleted,
  filePath1,
  filePath2,
  queuedImages,
  uploads,
} from "./setup";

const fr = (text: string) => ({ [LOCALE]: text });
const renamed = (text: string) => ({ update: named(text) });
const valuesOf = (texts: readonly string[]) =>
  texts.map((text) => ({ translations: named(text) }));

const categoryName = async (id: string) =>
  (
    await db.query.categoryTranslation.findFirst({
      where: { categoryId: id, locale: LOCALE },
    })
  )?.name;

const attributeName = async (id: string) =>
  (
    await db.query.attributeTranslation.findFirst({
      where: { attributeId: id, locale: LOCALE },
    })
  )?.name;

const storedValues = async (attributeId: string) =>
  (
    await db.query.attributeValue.findMany({
      where: { attributeId },
      orderBy: { id: "asc" },
      with: { translations: { columns: { value: true } } },
    })
  ).map(({ translations, ...value }) => ({
    ...value,
    value: translations[0]?.value,
  }));

describe.concurrent("category PATCH", () => {
  test("should return a value renamed while the patch is running", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 1,
    });
    const value = category.attributes[0]?.values[0];
    expectDefined(value);
    const route = api.categories({ id: category.id });
    const { data } = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select()
          .from(categoryTranslationTable)
          .where(eq(categoryTranslationTable.categoryId, category.id))
          .for("update"),
      () => route.patch({ translations: renamed("renamed while running") }),
      () =>
        db
          .update(attributeValueTranslationTable)
          .set({ value: "renamed" })
          .where(
            and(
              eq(attributeValueTranslationTable.attributeValueId, value.id),
              eq(attributeValueTranslationTable.locale, LOCALE),
            ),
          ),
    );
    expectDefined(data);
    expect(data.attributes[0]?.values[0]?.value).toEqual(fr("renamed"));
    expect((await route.get({ query: { locale: LOCALE } })).data).toEqual(data);
  });

  test.each(["category", "attribute", "value"] as const)(
    "should refuse to remove the enabled language from a %s",
    async (target) => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
        attributeValueCount: 1,
      });
      const [attribute] = category.attributes;
      const [value] = attribute?.values ?? [];
      expectDefined(attribute);
      expectDefined(value);
      const removed = { delete: [LOCALE] };
      const route = api.categories({ id: category.id });
      const before = await route.get({ query: { locale: LOCALE } });
      const { error } = await route.patch(
        target === "category"
          ? { translations: removed }
          : {
              attributes: {
                update: [
                  target === "attribute"
                    ? { id: attribute.id, translations: removed }
                    : {
                        id: attribute.id,
                        values: {
                          update: [{ id: value.id, translations: removed }],
                        },
                      },
                ],
              },
            },
      );
      expect(error).toMatchObject({
        status: 409,
        value: { code: "TRANSLATION_REQUIRED" },
      });
      expect((await route.get({ query: { locale: LOCALE } })).data).toEqual(
        before.data,
      );
    },
  );

  test("should reject a language not added to the shop", async () => {
    const category = await createTestCategory({ testDb });
    const { error } = await api.categories({ id: category.id }).patch({
      translations: {
        create: [{ locale: "nl", name: "unknown language" }],
      },
    });
    expect(error).toMatchObject({
      status: 404,
      value: { code: "LOCALE_NOT_FOUND" },
    });
    expect(await categoryName(category.id)).toBe(category.name);
  });

  test("should reject the name of another category in the same language", async () => {
    const [first, second] = await Promise.all([
      createTestCategory({ testDb }),
      createTestCategory({ testDb }),
    ]);
    const { error } = await api
      .categories({ id: first.id })
      .patch({ translations: renamed(second.name) });
    expect(error).toMatchObject({
      status: 409,
      value: { code: "CATEGORY_NAME_ALREADY_EXISTS" },
    });
    expect(await categoryName(first.id)).toBe(first.name);
  });

  test("should swap attribute names and value labels", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 2,
      attributeValueCount: 2,
    });
    const [a, b] = category.attributes;
    expectDefined(a?.values[0]);
    expectDefined(a.values[1]);
    expectDefined(b);
    const [first, second] = a.values;
    const { data, error } = await api.categories({ id: category.id }).patch({
      attributes: {
        update: [
          {
            id: a.id,
            translations: renamed(b.name),
            values: {
              update: [
                { id: first.id, translations: renamed(second.value) },
                { id: second.id, translations: renamed(first.value) },
              ],
            },
          },
          { id: b.id, translations: renamed(a.name) },
        ],
      },
    });
    expect(error).toBeNull();
    const swapped = data?.attributes.find(({ id }) => id === a.id);
    expect(data?.attributes.find(({ id }) => id === b.id)?.name).toEqual(
      fr(a.name),
    );
    expect(swapped).toMatchObject({
      name: fr(b.name),
      values: expect.arrayContaining([
        expect.objectContaining({ id: first.id, value: fr(second.value) }),
        expect.objectContaining({ id: second.id, value: fr(first.value) }),
      ]),
    });
  });

  test.each(["update", "delete"] as const)(
    "should reject foreign value during %s without writing",
    async (operation) => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 2,
        attributeValueCount: 2,
      });
      const [target, other] = category.attributes;
      expectDefined(target);
      expectDefined(other);
      const [foreign] = other.values;
      expectDefined(foreign);
      const before = await api
        .categories({ id: category.id })
        .get({ query: { locale: LOCALE } });
      expectDefined(before.data);
      const result = await api.categories({ id: category.id }).patch({
        translations: renamed(`${category.name} renamed`),
        attributes: {
          update: [
            {
              id: target.id,
              values:
                operation === "update"
                  ? {
                      update: [
                        { id: foreign.id, translations: renamed("changed") },
                      ],
                    }
                  : { delete: [foreign.id] },
            },
          ],
        },
      });
      expect(result.error).toMatchObject({
        status: 404,
        value: { code: "CATEGORY_ATTRIBUTE_VALUE_NOT_FOUND" },
      });
      expect(
        (
          await api
            .categories({ id: category.id })
            .get({ query: { locale: LOCALE } })
        ).data,
      ).toEqual(before.data);
    },
  );

  test.each([
    "attribute overlap",
    "value overlap",
    "duplicate value id",
    "duplicate value text",
    "duplicate attribute name",
  ] as const)(
    "should reject contradictory operations: %s",
    async (scenario) => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
        attributeValueCount: 2,
      });
      const [attribute] = category.attributes;
      expectDefined(attribute);
      const [value] = attribute.values;
      expectDefined(value);
      const operations = {
        "attribute overlap": {
          update: [{ id: attribute.id }],
          delete: [attribute.id],
        },
        "value overlap": {
          update: [
            {
              id: attribute.id,
              values: {
                update: [{ id: value.id, translations: renamed("changed") }],
                delete: [value.id],
              },
            },
          ],
        },
        "duplicate value id": {
          update: [
            {
              id: attribute.id,
              values: {
                update: [
                  { id: value.id, translations: renamed("first") },
                  { id: value.id, translations: renamed("second") },
                ],
              },
            },
          ],
        },
        "duplicate value text": {
          update: [
            {
              id: attribute.id,
              values: {
                create: valuesOf(["changed"]),
                update: [{ id: value.id, translations: renamed("changed") }],
              },
            },
          ],
        },
        "duplicate attribute name": {
          create: [
            { translations: named("changed"), values: valuesOf(["sample"]) },
          ],
          update: [{ id: attribute.id, translations: renamed("changed") }],
        },
      } satisfies Record<typeof scenario, CategoryModel.attributeOperations>;
      const before = await api
        .categories({ id: category.id })
        .get({ query: { locale: LOCALE } });
      expectDefined(before.data);
      const result = await api.categories({ id: category.id }).patch({
        translations: renamed(`${category.name} renamed`),
        attributes: operations[scenario],
      });
      expect(result.error).toMatchObject({ status: 422 });
      expect(
        (
          await api
            .categories({ id: category.id })
            .get({ query: { locale: LOCALE } })
        ).data,
      ).toEqual(before.data);
    },
  );

  test.each([
    [
      "create",
      {
        create: valuesOf(Array.from({ length: 101 }, (_, i) => `value ${i}`)),
      },
    ],
    [
      "update",
      {
        update: Array.from({ length: 101 }, (_, i) => ({
          id: Bun.randomUUIDv7(),
          translations: renamed(`value ${i}`),
        })),
      },
    ],
    [
      "delete",
      { delete: Array.from({ length: 101 }, () => Bun.randomUUIDv7()) },
    ],
  ] satisfies [string, CategoryModel.attributeValueOperations][])(
    "should reject too many values to %s",
    async (_, values) => {
      const category = await createTestCategory({ testDb });
      const { error } = await api.categories({ id: category.id }).patch({
        attributes: { update: [{ id: Bun.randomUUIDv7(), values }] },
      });

      expect(error).toMatchObject({ status: 422 });
    },
  );

  test.each(["attribute", "value"] as const)(
    "should refuse to delete an %s used by variants and roll back",
    async (target) => {
      const category = await createTestCategory({
        testDb,
        attributeCount: 1,
        attributeValueCount: 2,
      });
      const [attribute] = category.attributes;
      const [value] = attribute?.values ?? [];
      expectDefined(attribute);
      expectDefined(value);
      await createProductUsingValues(testDb, category.id, [value.id]);
      const before = await api
        .categories({ id: category.id })
        .get({ query: { locale: LOCALE } });

      const { error } = await api.categories({ id: category.id }).patch({
        translations: renamed(`${category.name} renamed`),
        attributes:
          target === "attribute"
            ? { delete: [attribute.id] }
            : {
                update: [{ id: attribute.id, values: { delete: [value.id] } }],
              },
      });

      expect(error).toMatchObject({
        status: 409,
        value: { code: "ATTRIBUTE_VALUE_IN_USE" },
      });
      const after = await api
        .categories({ id: category.id })
        .get({ query: { locale: LOCALE } });
      expect(after.data).toEqual(before.data);
    },
  );

  test.each(["sql conflict", "invalid attribute", "missing category"] as const)(
    "should clean new uploads and preserve stored images after %s",
    async (scenario) => {
      const category = await createTestCategory({ testDb, attributeCount: 1 });
      const [attribute] = category.attributes;
      expectDefined(attribute);
      const before = await api
        .categories({ id: category.id })
        .get({ query: { locale: LOCALE } });
      expectDefined(before.data);
      const name = `${category.name} renamed`;
      const result = await api
        .categories({
          id:
            scenario === "missing category" ? Bun.randomUUIDv7() : category.id,
        })
        .patch({
          translations: renamed(name),
          file: file(filePath2),
          ...(scenario === "sql conflict" && {
            attributes: {
              create: [
                {
                  translations: named(attribute.name),
                  values: valuesOf(["sample"]),
                },
              ],
            },
          }),
          ...(scenario === "invalid attribute" && {
            attributes: { delete: [Bun.randomUUIDv7()] },
          }),
        });
      expect(result.error).toMatchObject({
        status: scenario === "sql conflict" ? 409 : 404,
      });
      expect(
        (
          await api
            .categories({ id: category.id })
            .get({ query: { locale: LOCALE } })
        ).data,
      ).toEqual(before.data);
      const keys = uploads.uploadedFiles
        .filter((uploaded) =>
          uploaded.name.startsWith(`${name.replaceAll(" ", "-")}-`),
        )
        .map(({ customId }) => customId as string);
      expect(keys).toHaveLength(scenario === "missing category" ? 0 : 3);
      expect(await queuedImages(keys)).toEqual(
        [...keys].sort().map((fileKey) => ({ fileKey, attempts: 0 })),
      );
      for (const key of keys) {
        expect(uploads.deleteFiles).not.toHaveBeenCalledWith(
          expect.arrayContaining([key]),
        );
      }
      expect(
        await db
          .select()
          .from(imageDeletionTable)
          .where(
            inArray(imageDeletionTable.fileKey, [
              before.data.image.keyThumb,
              before.data.image.keyMedium,
              before.data.image.keyLarge,
            ]),
          ),
      ).toEqual([]);
      for (const key of [
        before.data.image.keyThumb,
        before.data.image.keyMedium,
        before.data.image.keyLarge,
      ]) {
        expect(uploads.deleteFiles).not.toHaveBeenCalledWith(
          expect.arrayContaining([key]),
        );
      }
    },
  );

  test.each([false, true])(
    "should delete old upload keys after replacement with attributes: %s",
    async (withAttributes) => {
      const category = await createTestCategory({ testDb });
      const before = await api
        .categories({ id: category.id })
        .get({ query: { locale: LOCALE } });
      expectDefined(before.data);
      const result = await api.categories({ id: category.id }).patch({
        translations: renamed(category.name),
        file: file(filePath2),
        ...(withAttributes && {
          attributes: {
            create: [
              { translations: named("origin"), values: valuesOf(["france"]) },
            ],
          },
        }),
      });
      expect(result.status).toBe(200);
      expectDefined(result.data);
      expect(
        (
          await api
            .categories({ id: category.id })
            .get({ query: { locale: LOCALE } })
        ).data,
      ).toEqual(result.data);
      const keys = [
        before.data.image.keyThumb,
        before.data.image.keyMedium,
        before.data.image.keyLarge,
      ];
      await expectDeleted(keys);
      expect(
        await queuedImages([
          result.data.image.keyThumb,
          result.data.image.keyMedium,
          result.data.image.keyLarge,
        ]),
      ).toEqual([]);
      for (const key of [
        result.data.image.keyThumb,
        result.data.image.keyMedium,
        result.data.image.keyLarge,
      ]) {
        expect(uploads.deleteFiles).not.toHaveBeenCalledWith(
          expect.arrayContaining([key]),
        );
      }
    },
  );

  test.each([
    { existing: 1, deleted: 1, created: [], valid: false },
    { existing: 1, deleted: 1, created: ["replacement"], valid: true },
    { existing: 2, deleted: 1, created: [], valid: true },
    { existing: 2, deleted: 2, created: [], valid: false },
    { existing: 1, deleted: 0, created: [], valid: true },
  ])("should validate remaining values: %j", async (scenario) => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: scenario.existing,
    });
    const [attribute] = category.attributes;
    expectDefined(attribute);
    const name = `${category.name} renamed`;
    const runPatch = () =>
      api.categories({ id: category.id }).patch({
        translations: renamed(name),
        attributes: {
          update: [
            {
              id: attribute.id,
              values: {
                ...(scenario.deleted > 0 && {
                  delete: attribute.values
                    .slice(0, scenario.deleted)
                    .map(({ id }) => id),
                }),
                ...(scenario.created.length > 0 && {
                  create: valuesOf(scenario.created),
                }),
              },
            },
          ],
        },
      });
    const { data, error } = await runPatch();
    if (scenario.valid) {
      expect(data).toMatchObject({ id: category.id, name: fr(name) });
    } else {
      expect(error).toMatchObject({
        status: 400,
        value: { code: "ATTRIBUTE_VALUE_LAST_VALUE" },
      });
    }
    expect(await categoryName(category.id)).toBe(
      scenario.valid ? name : category.name,
    );
  });

  test("should gate attribute deletion and cascade values", async () => {
    const category = await createTestCategory({ testDb, attributeCount: 1 });
    const otherCategory = await createTestCategory({
      testDb,
      attributeCount: 1,
    });
    const [attribute] = category.attributes;
    const [otherAttribute] = otherCategory.attributes;
    expectDefined(attribute);
    expectDefined(otherAttribute);

    const rejected = await api.categories({ id: category.id }).patch({
      translations: renamed(`${category.name} renamed`),
      attributes: { delete: [attribute.id, otherAttribute.id] },
    });
    expect(rejected.error).toMatchObject({
      status: 404,
      value: { code: "CATEGORY_ATTRIBUTE_NOT_FOUND" },
    });
    expect(await categoryName(category.id)).toBe(category.name);
    expect(
      await db.query.attribute.findFirst({ where: { id: attribute.id } }),
    ).toBeDefined();
    expect(
      await db.query.attribute.findFirst({ where: { id: otherAttribute.id } }),
    ).toBeDefined();

    const result = await api.categories({ id: category.id }).patch({
      translations: renamed(category.name),
      attributes: { delete: [attribute.id] },
    });
    expect(result.data).toMatchObject({ id: category.id });
    expect(
      await db.query.attribute.findFirst({ where: { id: attribute.id } }),
    ).toBeUndefined();
    expect(
      await db.$count(
        attributeValueTable,
        eq(attributeValueTable.attributeId, attribute.id),
      ),
    ).toBe(0);
    expect(
      await db.query.attribute.findFirst({ where: { id: otherAttribute.id } }),
    ).toBeDefined();
  });

  test("should rename attributes atomically and preserve omitted names", async () => {
    const category = await createTestCategory({ testDb, attributeCount: 3 });
    const [first, second, untouched] = category.attributes;
    expectDefined(first);
    expectDefined(second);
    expectDefined(untouched);
    const renamedCategory = `${category.name} renamed`;
    await api.categories({ id: category.id }).patch({
      translations: renamed(renamedCategory),
      attributes: {
        update: [
          { id: first.id, translations: renamed("renamed first") },
          { id: second.id, translations: renamed("renamed second") },
          { id: untouched.id },
        ],
      },
    });
    expect(await attributeName(first.id)).toBe("renamed first");
    expect(await storedValues(first.id)).toEqual(
      expect.arrayContaining(first.values),
    );
    expect(await attributeName(second.id)).toBe("renamed second");
    expect(await attributeName(untouched.id)).toBe(untouched.name);

    expect(
      (
        await api.categories({ id: category.id }).patch({
          translations: renamed(`${category.name} conflict`),
          attributes: {
            update: [
              { id: first.id, translations: renamed("rollback name") },
              { id: second.id, translations: renamed(untouched.name) },
            ],
          },
        })
      ).error,
    ).toMatchObject({
      status: 409,
      value: { code: "ATTRIBUTE_NAME_ALREADY_EXISTS" },
    });
    expect(await categoryName(category.id)).toBe(renamedCategory);
    expect(await attributeName(first.id)).toBe("renamed first");
    expect(await attributeName(second.id)).toBe("renamed second");
  });

  test("should create attributes and values atomically behind validation", async () => {
    const category = await createTestCategory({ testDb });
    const name = `${category.name} updated`;
    const specs: [string, string[]][] = [
      ["origin", ["france", "italy"]],
      ["form", ["powder"]],
    ];
    const input = specs.map(([attribute, values]) => ({
      translations: named(attribute),
      values: valuesOf(values),
    }));
    const result = await api.categories({ id: category.id }).patch({
      translations: renamed(name),
      attributes: { create: input },
    });
    expect(result.data).toMatchObject({ id: category.id, name: fr(name) });
    const stored = await db.query.attribute.findMany({
      where: { categoryId: category.id },
      columns: { id: true },
    });
    expect(stored).toHaveLength(input.length);
    expect(
      await Promise.all(
        stored.map(async ({ id }) => ({
          name: fr((await attributeName(id)) as string),
          values: (await storedValues(id)).map((value) => {
            expect(value.attributeId).toBe(id);
            return fr(value.value as string);
          }),
        })),
      ),
    ).toEqual(
      expect.arrayContaining(
        specs.map(([attribute, values]) => ({
          name: fr(attribute),
          values: values.map(fr),
        })),
      ),
    );

    const rejected = await api.categories({ id: category.id }).patch({
      translations: renamed(`${category.name} rejected`),
      attributes: {
        create: [
          { translations: named("blocked"), values: valuesOf(["sample"]) },
        ],
        delete: [Bun.randomUUIDv7()],
      },
    });
    expect(rejected.error).toMatchObject({
      status: 404,
      value: { code: "CATEGORY_ATTRIBUTE_NOT_FOUND" },
    });
    expect(
      await db.query.attribute.findMany({ where: { categoryId: category.id } }),
    ).toHaveLength(input.length);

    expect(
      (
        await api.categories({ id: category.id }).patch({
          translations: renamed(`${category.name} conflict`),
          attributes: {
            create: [
              {
                translations: named("rollback"),
                values: valuesOf(["duplicate", "duplicate"]),
              },
            ],
          },
        })
      ).error,
    ).toMatchObject({
      status: 422,
    });
    expect(
      await db.query.attribute.findMany({ where: { categoryId: category.id } }),
    ).toHaveLength(input.length);
    expect(await categoryName(category.id)).toBe(name);
  });

  test("should mutate existing attribute values atomically", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 3,
    });
    const [attribute] = category.attributes;
    expectDefined(attribute);
    const [relabeled, deleted, retained] = attribute.values;
    expectDefined(relabeled);
    expectDefined(deleted);
    expectDefined(retained);
    const name = `${category.name} updated`;
    const result = await api.categories({ id: category.id }).patch({
      translations: renamed(name),
      attributes: {
        update: [
          {
            id: attribute.id,
            values: {
              create: valuesOf(["added"]),
              update: [{ id: relabeled.id, translations: renamed("renamed") }],
              delete: [deleted.id],
            },
          },
        ],
      },
    });
    expect(result.data).toMatchObject({ id: category.id, name: fr(name) });
    const stored = await storedValues(attribute.id);
    expect(stored).toHaveLength(3);
    expect(stored).toEqual(
      expect.arrayContaining([
        { ...relabeled, value: "renamed", updatedAt: expect.any(Date) },
        retained,
        {
          id: expect.any(String),
          attributeId: attribute.id,
          value: "added",
          createdAt: expect.any(Date),
          updatedAt: expect.any(Date),
        },
      ]),
    );
    expect(
      (
        await api.categories({ id: category.id }).patch({
          translations: renamed(`${category.name} conflict`),
          attributes: {
            update: [
              {
                id: attribute.id,
                values: {
                  create: valuesOf(["rollback"]),
                  update: [
                    { id: relabeled.id, translations: renamed(retained.value) },
                  ],
                },
              },
            ],
          },
        })
      ).error,
    ).toMatchObject({
      status: 409,
      value: { code: "ATTRIBUTE_VALUE_ALREADY_EXISTS" },
    });
    expect(await storedValues(attribute.id)).toEqual(stored);
    expect(await categoryName(category.id)).toBe(name);
  });

  test("should replace category image atomically and only on replacement", async () => {
    const category = await createTestCategory({ testDb });
    const before = await db.query.image.findFirst({
      where: { id: category.imageId },
    });
    expectDefined(before);
    const unchanged = await api.categories({ id: category.id }).patch({
      translations: renamed(category.name),
    });
    expect(unchanged.data).toMatchObject({ id: category.id });
    expect(
      await db
        .select()
        .from(imageDeletionTable)
        .where(
          inArray(imageDeletionTable.fileKey, [
            before.keyThumb,
            before.keyMedium,
            before.keyLarge,
          ]),
        ),
    ).toEqual([]);
    expect(
      await db.query.image.findFirst({ where: { id: before.id } }),
    ).toEqual(before);

    const replaced = await api.categories({ id: category.id }).patch({
      translations: renamed(category.name),
      file: file(filePath2),
    });
    expect(replaced.data).toMatchObject({
      id: category.id,
      image: { id: before.id },
    });
    const after = await db.query.image.findFirst({ where: { id: before.id } });
    expectDefined(after);
    for (const field of [
      "keyThumb",
      "keyMedium",
      "keyLarge",
      "urlThumb",
      "urlMedium",
      "urlLarge",
    ] as const) {
      expect(after[field]).not.toBe(before[field]);
    }
    const rejected = await api.categories({ id: category.id }).patch({
      translations: renamed(category.name),
      file: file(filePath1),
      attributes: { delete: [Bun.randomUUIDv7()] },
    });
    expect(rejected.error).toMatchObject({ status: 404 });
    expect(
      await db.query.image.findFirst({ where: { id: before.id } }),
    ).toEqual(after);
  });

  test("should return the same category from PATCH and GET", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 3,
      attributeValueCount: 3,
    });
    const [changed, deleted] = category.attributes;
    expectDefined(changed);
    expectDefined(deleted);
    const [renamedValue, deletedValue] = changed.values;
    expectDefined(renamedValue);
    expectDefined(deletedValue);
    const { data: result, status } = await api
      .categories({ id: category.id })
      .patch({
        translations: renamed(`${category.name} updated`),
        attributes: {
          create: [
            {
              translations: named("new attribute"),
              values: valuesOf(["new value"]),
            },
          ],
          update: [
            {
              id: changed.id,
              translations: renamed("updated attribute"),
              values: {
                create: valuesOf(["added value"]),
                update: [
                  {
                    id: renamedValue.id,
                    translations: renamed("renamed value"),
                  },
                ],
                delete: [deletedValue.id],
              },
            },
          ],
          delete: [deleted.id],
        },
      });
    expect(status).toBe(200);
    expectDefined(result);
    const { data: stored } = await api
      .categories({ id: category.id })
      .get({ query: { locale: LOCALE } });
    expectDefined(stored);
    const normalize = <
      T extends { attributes: { id: string; values: { id: string }[] }[] },
    >(
      value: T,
    ) => ({
      ...value,
      attributes: value.attributes
        .map((attribute) => ({
          ...attribute,
          values: [...attribute.values].sort((a, b) =>
            a.id.localeCompare(b.id),
          ),
        }))
        .sort((a, b) => a.id.localeCompare(b.id)),
    });
    expect(normalize(stored)).toEqual(normalize(result));
    const updated = result.attributes.find(({ id }) => id === changed.id);
    expectDefined(updated);
    // DB default (createdAt) and JS clock (updatedAt) must share a time zone
    for (const { createdAt, updatedAt } of [updated, result]) {
      const elapsed = updatedAt.getTime() - createdAt.getTime();
      expect(elapsed).toBeGreaterThanOrEqual(0);
      expect(elapsed).toBeLessThan(60_000);
    }
    expect(result.attributes).toHaveLength(3);

    const { data: empty } = await api.categories({ id: category.id }).patch({
      attributes: { delete: result.attributes.map(({ id }) => id) },
    });
    expect(empty).toMatchObject({
      id: category.id,
      attributes: [],
    });
  });

  test("should serialize concurrent patches deleting different values", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 2,
    });
    const [attribute] = category.attributes;
    expectDefined(attribute);
    const results = await Promise.all(
      attribute.values.map(({ id }) =>
        api.categories({ id: category.id }).patch({
          translations: renamed(category.name),
          attributes: {
            update: [{ id: attribute.id, values: { delete: [id] } }],
          },
        }),
      ),
    );
    expect(results.map(({ status }) => status).sort()).toEqual([200, 400]);
    expect(results.find(({ status }) => status === 400)?.error).toMatchObject({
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

  test("should reject deleting all values across repeated attribute updates", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 2,
    });
    const [attribute] = category.attributes;
    expectDefined(attribute);
    const result = await api.categories({ id: category.id }).patch({
      translations: renamed(category.name),
      attributes: {
        update: attribute.values.map((value) => ({
          id: attribute.id,
          values: { delete: [value.id] },
        })),
      },
    });
    expect(result.error).toMatchObject({
      status: 422,
    });
    expect(
      await db.$count(
        attributeValueTable,
        eq(attributeValueTable.attributeId, attribute.id),
      ),
    ).toBe(2);
  });

  test("should allow replacing the last value atomically", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 1,
    });
    const [attribute] = category.attributes;
    expectDefined(attribute);
    const result = await api.categories({ id: category.id }).patch({
      translations: renamed(category.name),
      attributes: {
        update: [
          {
            id: attribute.id,
            values: {
              delete: attribute.values.map((value) => value.id),
              create: valuesOf(["replacement"]),
            },
          },
        ],
      },
    });
    expect(result.status).toBe(200);
    expect(
      (await storedValues(attribute.id)).map(({ value }) => value),
    ).toEqual(["replacement"]);
  });

  test("should update category with new name only", async () => {
    const category = await api.categories.post({
      translations: named("initial category"),
      file: file(filePath1),
    });
    expectDefined(category.data);

    const { data, status } = await api
      .categories({ id: category.data.id })
      .patch({
        translations: renamed("updated category"),
      });

    expect(status).toBe(200);
    expectDefined(data);
    expect(data).toHaveProperty("id");
    expect(data).toHaveProperty("name", fr("updated category"));
  });

  test("should update category with new file only", async () => {
    const category = await api.categories.post({
      translations: named("categoryuno"),
      file: file(filePath1),
    });
    expectDefined(category.data);

    const { data, status } = await api
      .categories({ id: category.data.id })
      .patch({
        file: file(filePath2),
      });

    expect(status).toBe(200);
    expectDefined(data);
    expect(data).toHaveProperty("id");
    expect(data.name).toEqual(category.data.name);
    expect(data.image).not.toBe(category.data.image);
  });

  test("should update category with new file and new name", async () => {
    const category = await api.categories.post({
      translations: named("categorydos"),
      file: file(filePath1),
    });
    expectDefined(category.data);

    const { data, status } = await api
      .categories({ id: category.data.id })
      .patch({
        translations: renamed("new category"),
        file: file(filePath1),
      });

    expect(status).toBe(200);
    expectDefined(data);
    expect(data).toHaveProperty("id");
    expect(data).toHaveProperty("name", fr("new category"));
    expect(data.image).not.toBe(category.data.image);
  });

  test("should update category with new attribute", async () => {
    const category = await api.categories.post({
      translations: named("category for attribute"),
      file: file(filePath1),
    });
    expectDefined(category.data);
    expect(category.data.attributes).toEqual([]);

    const { data, status } = await api
      .categories({ id: category.data.id })
      .patch({
        attributes: {
          create: [
            {
              translations: named("couleur"),
              values: valuesOf(["noir", "blanc"]),
            },
          ],
        },
      });

    expect(status).toBe(200);
    expectDefined(data);
    expect(data.attributes).toHaveLength(1);
    expect(data.attributes[0]).toHaveProperty("name", fr("couleur"));
    expect(data.attributes[0]?.values).toHaveLength(2);
    expect(data.attributes[0]?.values[0]).toHaveProperty("value", fr("noir"));
    expect(data.attributes[0]?.values[1]).toHaveProperty("value", fr("blanc"));
  });

  test("should update category with multiple attribute operations", async () => {
    const category = await api.categories.post({
      translations: named("multi ops category"),
      file: file(filePath1),
      attributes: [
        {
          translations: named("couleur"),
          values: valuesOf(["noir"]),
        },
        {
          translations: named("taille"),
          values: valuesOf(["small"]),
        },
        {
          translations: named("poids"),
          values: valuesOf(["cent grammes"]),
        },
      ],
    });

    expectDefined(category.data);
    expect(category.data.attributes).toHaveLength(3);

    const attributeToUpdate = category.data.attributes.find(
      (a) => a.name[LOCALE] === "couleur",
    );
    const attributeToDelete = category.data.attributes.find(
      (a) => a.name[LOCALE] === "poids",
    );
    expectDefined(attributeToUpdate);
    expectDefined(attributeToDelete);

    const { data, status } = await api
      .categories({ id: category.data.id })
      .patch({
        attributes: {
          create: [
            {
              translations: named("origine"),
              values: valuesOf(["france", "inde"]),
            },
          ],
          update: [
            {
              id: attributeToUpdate.id,
              translations: renamed("color"),
            },
          ],
          delete: [attributeToDelete.id],
        },
      });

    expect(status).toBe(200);
    expectDefined(data);
    expect(data.attributes).toHaveLength(3);

    const updatedAttr = data.attributes.find(
      (a: { id: string }) => a.id === attributeToUpdate.id,
    );
    const createdAttr = data.attributes.find(
      (a) => a.name[LOCALE] === "origine",
    );
    const deletedAttr = data.attributes.find(
      (a: { id: string }) => a.id === attributeToDelete.id,
    );

    expectDefined(updatedAttr);
    expect(updatedAttr.name).toEqual(fr("color"));
    expectDefined(createdAttr);
    expect(createdAttr.values).toHaveLength(2);
    expect(deletedAttr).toBeUndefined();
  });

  test("should update attribute name only", async () => {
    const category = await api.categories.post({
      translations: named("update name category"),
      file: file(filePath1),
      attributes: [
        {
          translations: named("couleur"),
          values: valuesOf(["noir", "blanc", "rouge"]),
        },
      ],
    });

    expectDefined(category.data);
    const attributeId = category.data.attributes[0]?.id;
    expectDefined(attributeId);

    const { data, status } = await api
      .categories({ id: category.data.id })
      .patch({
        attributes: {
          update: [
            {
              id: attributeId,
              translations: renamed("color"),
            },
          ],
        },
      });

    expect(status).toBe(200);
    expectDefined(data);
    expect(data.attributes).toHaveLength(1);
    expect(data.attributes[0]).toHaveProperty("name", fr("color"));
    expect(data.attributes[0]?.values).toHaveLength(3);
  });

  test("should delete attribute and cascade delete values", async () => {
    const category = await api.categories.post({
      translations: named("delete attr category"),
      file: file(filePath1),
      attributes: [
        {
          translations: named("couleur"),
          values: valuesOf(["noir", "blanc"]),
        },
        {
          translations: named("taille"),
          values: valuesOf(["small", "medium"]),
        },
      ],
    });

    expectDefined(category.data);
    expect(category.data.attributes).toHaveLength(2);
    const [attributeToDelete] = category.data.attributes;
    expectDefined(attributeToDelete);

    const { data, status } = await api
      .categories({ id: category.data.id })
      .patch({
        attributes: {
          delete: [attributeToDelete.id],
        },
      });

    expect(status).toBe(200);
    expectDefined(data);
    expect(data.attributes).toHaveLength(1);
    expect(
      data.attributes.find(
        (a: { id: string }) => a.id === attributeToDelete.id,
      ),
    ).toBeUndefined();
  });

  test("should error if creating attribute with duplicate name", async () => {
    const category = await api.categories.post({
      translations: named("duplicate create category"),
      file: file(filePath1),
      attributes: [
        {
          translations: named("couleur"),
          values: valuesOf(["noir"]),
        },
      ],
    });

    expectDefined(category.data);

    const { error, status } = await api
      .categories({ id: category.data.id })
      .patch({
        attributes: {
          create: [
            {
              translations: named("couleur"),
              values: valuesOf(["blanc"]),
            },
          ],
        },
      });

    expect(status).toBe(409);
    expect(error).toMatchObject({ status });
  });

  test("should error if updating attribute to duplicate name", async () => {
    const category = await api.categories.post({
      translations: named("duplicate update category"),
      file: file(filePath1),
      attributes: [
        {
          translations: named("couleur"),
          values: valuesOf(["noir"]),
        },
        {
          translations: named("taille"),
          values: valuesOf(["small"]),
        },
      ],
    });

    expectDefined(category.data);
    const tailleAttribute = category.data.attributes.find(
      (a) => a.name[LOCALE] === "taille",
    );
    expectDefined(tailleAttribute);

    const { error, status } = await api
      .categories({ id: category.data.id })
      .patch({
        attributes: {
          update: [
            {
              id: tailleAttribute.id,
              translations: renamed("couleur"),
            },
          ],
        },
      });

    expect(status).toBe(409);
    expect(error).toMatchObject({ status });
  });

  test("should update category name and attributes together", async () => {
    const category = await api.categories.post({
      translations: named("combined update category"),
      file: file(filePath1),
      attributes: [
        {
          translations: named("couleur"),
          values: valuesOf(["noir"]),
        },
      ],
    });

    expectDefined(category.data);

    const { data, status } = await api
      .categories({ id: category.data.id })
      .patch({
        translations: renamed("renamed category"),
        attributes: {
          create: [
            {
              translations: named("taille"),
              values: valuesOf(["small", "large"]),
            },
          ],
        },
      });

    expect(status).toBe(200);
    expectDefined(data);
    expect(data.name).toEqual(fr("renamed category"));
    expect(data.attributes).toHaveLength(2);
  });

  test("should create new attribute values", async () => {
    const category = await api.categories.post({
      translations: named("category with values"),
      file: file(filePath1),
      attributes: [
        {
          translations: named("couleur"),
          values: valuesOf(["noir", "blanc"]),
        },
      ],
    });

    expectDefined(category.data);
    const attributeId = category.data.attributes[0]?.id;
    expectDefined(attributeId);

    const { data, status } = await api
      .categories({ id: category.data.id })
      .patch({
        attributes: {
          update: [
            {
              id: attributeId,
              values: {
                create: valuesOf(["rouge", "vert"]),
              },
            },
          ],
        },
      });

    expect(status).toBe(200);
    expectDefined(data);
    expect(data.attributes).toHaveLength(1);
    expect(data.attributes[0]?.values).toHaveLength(4);
    expect(
      data.attributes[0]?.values.map((v) => v.value[LOCALE]).sort(),
    ).toEqual(["blanc", "noir", "rouge", "vert"]);
  });

  test("should delete attribute values", async () => {
    const category = await api.categories.post({
      translations: named("category for deletion"),
      file: file(filePath1),
      attributes: [
        {
          translations: named("taille"),
          values: valuesOf(["small", "medium", "large"]),
        },
      ],
    });

    expectDefined(category.data);
    const [attribute] = category.data.attributes;
    expectDefined(attribute);
    const valueToDelete = attribute.values.find(
      (v) => v.value[LOCALE] === "medium",
    );
    expectDefined(valueToDelete);

    const { data, status } = await api
      .categories({ id: category.data.id })
      .patch({
        attributes: {
          update: [
            {
              id: attribute.id,
              values: {
                delete: [valueToDelete.id],
              },
            },
          ],
        },
      });

    expect(status).toBe(200);
    expectDefined(data);
    expect(data.attributes[0]?.values).toHaveLength(2);
    expect(
      data.attributes[0]?.values.map((v) => v.value[LOCALE]).sort(),
    ).toEqual(["large", "small"]);
  });

  test("should create and delete values in same operation", async () => {
    const category = await api.categories.post({
      translations: named("category for combined ops"),
      file: file(filePath1),
      attributes: [
        {
          translations: named("couleur"),
          values: valuesOf(["noir", "blanc", "gris"]),
        },
      ],
    });

    expectDefined(category.data);
    const [attribute] = category.data.attributes;
    expectDefined(attribute);
    const valueToDelete = attribute.values.find(
      (v) => v.value[LOCALE] === "gris",
    );
    expectDefined(valueToDelete);

    const { data, status } = await api
      .categories({ id: category.data.id })
      .patch({
        attributes: {
          update: [
            {
              id: attribute.id,
              values: {
                create: valuesOf(["rouge", "bleu"]),
                delete: [valueToDelete.id],
              },
            },
          ],
        },
      });

    expect(status).toBe(200);
    expectDefined(data);
    expect(data.attributes[0]?.values).toHaveLength(4);
    expect(
      data.attributes[0]?.values.map((v) => v.value[LOCALE]).sort(),
    ).toEqual(["blanc", "bleu", "noir", "rouge"]);
  });

  test("should fail when creating duplicate value", async () => {
    const category = await api.categories.post({
      translations: named("category duplicate test"),
      file: file(filePath1),
      attributes: [
        {
          translations: named("couleur"),
          values: valuesOf(["noir", "blanc"]),
        },
      ],
    });

    expectDefined(category.data);
    const attributeId = category.data.attributes[0]?.id;
    expectDefined(attributeId);

    const { status, error } = await api
      .categories({ id: category.data.id })
      .patch({
        attributes: {
          update: [
            {
              id: attributeId,
              values: {
                create: valuesOf(["noir"]), // Already exists
              },
            },
          ],
        },
      });

    expect(status).toBe(409);
    expect(error).toMatchObject({ status });
    expect(error).toMatchObject({
      status: 409,
      value: { code: "ATTRIBUTE_VALUE_ALREADY_EXISTS" },
    });
  });

  test("should fail when deleting non-existent value ID", async () => {
    const category = await api.categories.post({
      translations: named("category invalid id test"),
      file: file(filePath1),
      attributes: [
        {
          translations: named("couleur"),
          values: valuesOf(["noir"]),
        },
      ],
    });

    expectDefined(category.data);
    const attributeId = category.data.attributes[0]?.id;
    expectDefined(attributeId);

    const { status, error } = await api
      .categories({ id: category.data.id })
      .patch({
        attributes: {
          update: [
            {
              id: attributeId,
              values: {
                delete: ["00000000-0000-0000-0000-000000000000"],
              },
            },
          ],
        },
      });

    expect(status).toBe(404);
    expect(error).toMatchObject({ status });
    expect(error).toMatchObject({
      status: 404,
      value: { code: "CATEGORY_ATTRIBUTE_VALUE_NOT_FOUND" },
    });
  });

  test("should update attribute name and values together", async () => {
    const category = await api.categories.post({
      translations: named("category combined update"),
      file: file(filePath1),
      attributes: [
        {
          translations: named("couleur"),
          values: valuesOf(["noir", "blanc"]),
        },
      ],
    });

    expectDefined(category.data);
    const [attribute] = category.data.attributes;
    expectDefined(attribute);

    const { data, status } = await api
      .categories({ id: category.data.id })
      .patch({
        attributes: {
          update: [
            {
              id: attribute.id,
              translations: renamed("color"),
              values: {
                create: valuesOf(["rouge"]),
              },
            },
          ],
        },
      });

    expect(status).toBe(200);
    expectDefined(data);
    expect(data.attributes[0]?.name).toEqual(fr("color"));
    expect(data.attributes[0]?.values).toHaveLength(3);
    expect(
      data.attributes[0]?.values.map((v) => v.value[LOCALE]).sort(),
    ).toEqual(["blanc", "noir", "rouge"]);
  });

  test("should update only values without changing name", async () => {
    const category = await api.categories.post({
      translations: named("category values only"),
      file: file(filePath1),
      attributes: [
        {
          translations: named("taille"),
          values: valuesOf(["small"]),
        },
      ],
    });

    expectDefined(category.data);
    const attributeId = category.data.attributes[0]?.id;
    expectDefined(attributeId);

    const { data, status } = await api
      .categories({ id: category.data.id })
      .patch({
        attributes: {
          update: [
            {
              id: attributeId,
              values: {
                create: valuesOf(["large", "medium"]),
              },
            },
          ],
        },
      });

    expect(status).toBe(200);
    expectDefined(data);
    expect(data.attributes[0]?.name).toEqual(fr("taille"));
    expect(data.attributes[0]?.values).toHaveLength(3);
  });
});
