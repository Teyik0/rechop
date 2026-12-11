import { describe, expect, test } from "bun:test";

import { and, eq, inArray } from "drizzle-orm";

import {
  attributeValueTable,
  attributeValueTranslationTable,
  categoryTranslationTable,
  imageDeletionTable,
} from "../../drizzle/schema";
import type * as CategoryModel from "../../src/modules/categories/model";
import { MAX_ATTRIBUTES } from "../../src/modules/shared";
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

const { db } = testDb;

const fr = (text: string) => ({ [LOCALE]: text });
const at = (version: number) => ({ headers: { "x-version": version } });
const newValue = (attributeId: string, text: string) => ({
  attributeId,
  translations: named(text),
});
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
      () =>
        route.patch(
          { translations: renamed("renamed while running") },
          at(category.version),
        ),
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

  test("should require the version the client read", async () => {
    const category = await createTestCategory({ testDb });
    const route = api.categories({ id: category.id });
    const missing = await route.patch(
      { translations: renamed("no version") },
      { headers: {} as never },
    );
    expect(missing.error).toMatchObject({ status: 422 });

    const saved = await route.patch(
      { translations: renamed(`${category.name} saved`) },
      at(category.version),
    );
    expect(saved.data).toMatchObject({ version: category.version + 1 });
    expect((await route.get({ query: { locale: LOCALE } })).data).toMatchObject(
      { version: category.version + 1 },
    );

    const stale = await route.patch(
      { translations: renamed(`${category.name} stale`) },
      at(category.version),
    );
    expect(stale.error).toMatchObject({
      status: 409,
      value: {
        code: "VERSION_CONFLICT",
        version: category.version + 1,
        detail: `Sent version ${category.version}, but the category is at version ${category.version + 1}: someone changed it. Read it again, then resend it with version ${category.version + 1}.`,
      },
    });
    expect(await categoryName(category.id)).toBe(`${category.name} saved`);
  });

  test.each([
    ["an empty body", {}],
    ["empty operations", { translations: {}, attributes: {}, values: {} }],
    [
      "empty lists",
      {
        translations: { create: [], update: [], delete: [] },
        attributes: { create: [], update: [], delete: [] },
        values: { create: [], update: [], delete: [] },
      },
    ],
  ] satisfies [string, CategoryModel.patchBody][])(
    "should change nothing with %s",
    async (_, body) => {
      const category = await createTestCategory({ testDb, attributeCount: 1 });
      const route = api.categories({ id: category.id });
      const before = await route.get({ query: { locale: LOCALE } });
      expectDefined(before.data);
      const { data, status } = await route.patch(body, at(category.version));
      expect(status).toBe(200);
      expect<unknown>(data).toEqual(before.data);
      expect((await route.get({ query: { locale: LOCALE } })).data).toEqual(
        before.data,
      );
    },
  );

  test("should accept empty lists next to a new image", async () => {
    const category = await createTestCategory({ testDb, attributeCount: 1 });
    const { data, status } = await api.categories({ id: category.id }).patch(
      {
        file: file(filePath2),
        translations: { create: [], update: [], delete: [] },
        attributes: { create: [], update: [], delete: [] },
        values: { create: [], update: [], delete: [] },
      },
      at(category.version),
    );
    expect(status).toBe(200);
    expect(data).toMatchObject({
      version: category.version + 1,
      attributes: [{ id: category.attributes[0]?.id }],
    });
  });

  test("should bump the version when an attribute or a value changes", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 2,
    });
    const [attribute] = category.attributes;
    expectDefined(attribute?.values[0]);
    const route = api.categories({ id: category.id });
    const renamedAttribute = await route.patch(
      {
        attributes: {
          update: [{ id: attribute.id, translations: renamed("bumped") }],
        },
      },
      at(1),
    );
    expect(renamedAttribute.data).toMatchObject({ version: 2 });
    const renamedValue = await route.patch(
      {
        values: {
          update: [
            { id: attribute.values[0].id, translations: renamed("bumped") },
          ],
        },
      },
      at(2),
    );
    expect(renamedValue.data).toMatchObject({ version: 3 });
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
      const bodies = {
        category: { translations: removed },
        attribute: {
          attributes: { update: [{ id: attribute.id, translations: removed }] },
        },
        value: {
          values: { update: [{ id: value.id, translations: removed }] },
        },
      } satisfies Record<typeof target, CategoryModel.patchBody>;
      const route = api.categories({ id: category.id });
      const before = await route.get({ query: { locale: LOCALE } });
      const { error } = await route.patch(bodies[target], at(category.version));
      expect(error).toMatchObject({
        status: 409,
        value: { code: "TRANSLATION_REQUIRED", locales: [LOCALE] },
      });
      expect((await route.get({ query: { locale: LOCALE } })).data).toEqual(
        before.data,
      );
    },
  );

  test("should reject a language not added to the shop", async () => {
    const category = await createTestCategory({ testDb });
    const { error } = await api.categories({ id: category.id }).patch(
      {
        translations: {
          create: [{ locale: "nl", name: "unknown language" }],
        },
      },
      at(category.version),
    );
    expect(error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            {
              field: "translations",
              code: "TRANSLATION_LOCALE_NOT_FOUND",
              locales: ["nl"],
            },
          ],
        },
      },
    });
    expect(await categoryName(category.id)).toBe(category.name);
  });

  test("should list every unresolved reference at once", async () => {
    const [category, other] = await Promise.all([
      createTestCategory({ testDb, attributeCount: 1, attributeValueCount: 1 }),
      createTestCategory({ testDb, attributeCount: 1, attributeValueCount: 1 }),
    ]);
    const [attribute] = category.attributes;
    const [foreign] = other.attributes;
    expectDefined(attribute);
    expectDefined(foreign?.values[0]);
    const missing = Bun.randomUUIDv7();
    const route = api.categories({ id: category.id });
    const before = await route.get({ query: { locale: LOCALE } });
    const { error } = await route.patch(
      {
        translations: { update: [{ locale: "en", name: "not there" }] },
        attributes: {
          update: [{ id: foreign.id, translations: renamed("foreign") }],
          delete: [missing],
        },
        values: {
          create: [newValue(foreign.id, "orphan")],
          update: [
            { id: foreign.values[0].id, translations: renamed("foreign") },
          ],
          delete: [missing],
        },
      },
      at(category.version),
    );
    expect(error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        detail:
          "Nothing was saved: the request has 5 problems. Fix each one listed in details.problems, then send it again.",
        details: {
          problems: [
            {
              field: "attributes",
              code: "CATEGORY_ATTRIBUTE_NOT_FOUND",
              ids: [foreign.id, missing],
              detail: `This category has no attribute ${foreign.id}, ${missing} to update or delete. Use attribute ids from get_category.`,
            },
            {
              field: "values.create",
              code: "CATEGORY_ATTRIBUTE_NOT_FOUND",
              ids: [foreign.id],
            },
            {
              field: "values",
              code: "CATEGORY_ATTRIBUTE_VALUE_NOT_FOUND",
              ids: [foreign.values[0].id, missing],
            },
            {
              field: "translations",
              code: "TRANSLATION_NOT_FOUND",
              locales: ["en"],
              detail:
                'This category has no "en" translation to update or delete. Send it under create to add it.',
            },
            {
              field: "translations",
              code: "TRANSLATION_LOCALE_NOT_FOUND",
              locales: ["en"],
            },
          ],
        },
      },
    });
    expect((await route.get({ query: { locale: LOCALE } })).data).toEqual(
      before.data,
    );
  });

  test("should refuse a value added to an attribute deleted in the same request", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 1,
    });
    const [attribute] = category.attributes;
    expectDefined(attribute?.values[0]);
    const { error } = await api.categories({ id: category.id }).patch(
      {
        attributes: { delete: [attribute.id] },
        values: {
          create: [newValue(attribute.id, "late")],
          delete: [attribute.values[0].id],
        },
      },
      at(category.version),
    );
    expect(error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            {
              field: "values.create",
              code: "CATEGORY_ATTRIBUTE_NOT_FOUND",
              ids: [attribute.id],
            },
            {
              field: "values",
              code: "CATEGORY_ATTRIBUTE_VALUE_NOT_FOUND",
              ids: [attribute.values[0].id],
            },
          ],
        },
      },
    });
    expect(await storedValues(attribute.id)).toHaveLength(1);
  });

  test("should reject the name of another category in the same language", async () => {
    const [first, second] = await Promise.all([
      createTestCategory({ testDb }),
      createTestCategory({ testDb }),
    ]);
    const { error } = await api
      .categories({ id: first.id })
      .patch({ translations: renamed(second.name) }, at(first.version));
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
    const { data, error } = await api.categories({ id: category.id }).patch(
      {
        attributes: {
          update: [
            { id: a.id, translations: renamed(b.name) },
            { id: b.id, translations: renamed(a.name) },
          ],
        },
        values: {
          update: [
            { id: first.id, translations: renamed(second.value) },
            { id: second.id, translations: renamed(first.value) },
          ],
        },
      },
      at(category.version),
    );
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

  test("should reject contradictory or malformed operations with a sentence", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 2,
    });
    const [attribute] = category.attributes;
    expectDefined(attribute);
    const [value] = attribute.values;
    expectDefined(value);
    const route = api.categories({ id: category.id });
    const before = await route.get({ query: { locale: LOCALE } });
    const cases: [CategoryModel.patchBody, string, string][] = [
      [
        {
          attributes: {
            update: [{ id: attribute.id, translations: renamed("changed") }],
            delete: [attribute.id],
          },
        },
        "/attributes",
        `Attribute ${attribute.id} is sent more than once across update and delete: send it once.`,
      ],
      [
        {
          values: {
            update: [{ id: value.id, translations: renamed("changed") }],
            delete: [value.id],
          },
        },
        "/values",
        `Attribute value ${value.id} is sent more than once across update and delete: send it once.`,
      ],
      [
        { values: { delete: [value.id, value.id] } },
        "/values",
        `Attribute value ${value.id} is sent more than once across update and delete: send it once.`,
      ],
      [
        {
          values: {
            create: [
              newValue(attribute.id, "same"),
              newValue(attribute.id, "same"),
            ],
          },
        },
        "/values",
        `The new values of attribute ${attribute.id} must be unique in each language.`,
      ],
      [
        {
          attributes: {
            create: [
              { translations: named("changed"), values: valuesOf(["sample"]) },
            ],
            update: [{ id: attribute.id, translations: renamed("changed") }],
          },
        },
        "/attributes",
        "Attribute names must be unique within a category, in each language",
      ],
      [
        { attributes: { upsert: [] } as never },
        "/attributes/upsert",
        "There is no field upsert in /attributes: send only the fields this route documents.",
      ],
      [
        {
          attributes: {
            update: [
              {
                id: attribute.id,
                translations: renamed("nested"),
                values: { delete: [value.id] },
              } as never,
            ],
          },
        },
        "/attributes/update/0/values",
        "There is no field values in /attributes/update/0: send only the fields this route documents.",
      ],
      [
        { name: "renamed" } as never,
        "/name",
        "There is no field name in the body: send only the fields this route documents.",
      ],
      [
        { translations: { rename: [] } as never },
        "/translations/rename",
        "There is no field rename in /translations: send only the fields this route documents.",
      ],
    ];
    for (const [body, property, detail] of cases) {
      // biome-ignore lint/performance/noAwaitInLoops: each case reads the same category
      const { error } = await route.patch(body, at(category.version));
      expect(error).toMatchObject({
        status: 422,
        value: { property, detail },
      });
    }
    expect((await route.get({ query: { locale: LOCALE } })).data).toEqual(
      before.data,
    );
  });

  test.each([
    ["an uppercase attribute name", "Invalid Name", ["powder"]],
    ["an attribute without values", "form", []],
    ["an uppercase value", "form", ["valid", "Invalid Value"]],
    ["a long attribute name", "a".repeat(101), ["abc"]],
    ["a long value", "form", ["a".repeat(101)]],
    ["a trailing space", "form", ["abc "]],
    ["a double space", "form", ["abc  def"]],
    ["a division sign", "÷÷÷", ["abc"]],
  ] satisfies [string, string, string[]][])(
    "should reject a new attribute with %s",
    async (_, name, values) => {
      const category = await createTestCategory({ testDb });
      const { error } = await api.categories({ id: category.id }).patch(
        {
          attributes: {
            create: [{ translations: named(name), values: valuesOf(values) }],
          },
        },
        at(category.version),
      );
      expect(error).toMatchObject({ status: 422 });
      expect(
        await db.query.attribute.findMany({
          where: { categoryId: category.id },
        }),
      ).toEqual([]);
    },
  );

  test("should reject invalid names in attribute and value edits", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 1,
    });
    const [attribute] = category.attributes;
    expectDefined(attribute?.values[0]);
    const route = api.categories({ id: category.id });
    const bodies: CategoryModel.patchBody[] = [
      {
        attributes: {
          update: [{ id: attribute.id, translations: renamed("Invalid Name") }],
        },
      },
      { values: { create: [newValue(attribute.id, "Invalid Value")] } },
      {
        values: {
          update: [
            {
              id: attribute.values[0].id,
              translations: renamed("Invalid Value"),
            },
          ],
        },
      },
      { values: { create: [{ attributeId: attribute.id, translations: [] }] } },
    ];
    const results = await Promise.all(
      bodies.map((body) => route.patch(body, at(category.version))),
    );
    for (const { error } of results) {
      expect(error).toMatchObject({ status: 422 });
    }
    expect(await attributeName(attribute.id)).toBe(attribute.name);
    expect(await storedValues(attribute.id)).toEqual(attribute.values);
  });

  test("should serialize a deletion and a patch of the same category", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 2,
    });
    const [attribute] = category.attributes;
    expectDefined(attribute?.values[0]);
    const route = api.categories({ id: category.id });
    const [deleted, patched] = await Promise.all([
      route.delete(),
      route.patch(
        { values: { delete: [attribute.values[0].id] } },
        at(category.version),
      ),
    ]);
    expect(deleted.status).toBe(200);
    expect([200, 404]).toContain(patched.status);
    expect(
      await db.$count(
        attributeValueTable,
        eq(attributeValueTable.attributeId, attribute.id),
      ),
    ).toBe(0);
  });

  test("should reject too many operations", async () => {
    const category = await createTestCategory({ testDb });
    const { error } = await api.categories({ id: category.id }).patch(
      {
        attributes: {
          delete: Array.from({ length: MAX_ATTRIBUTES + 1 }, () =>
            Bun.randomUUIDv7(),
          ),
        },
      },
      at(category.version),
    );
    expect(error).toMatchObject({
      status: 422,
      value: { property: "/attributes/delete" },
    });
  });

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

      const { error } = await api.categories({ id: category.id }).patch(
        {
          translations: renamed(`${category.name} renamed`),
          ...(target === "attribute"
            ? { attributes: { delete: [attribute.id] } }
            : { values: { delete: [value.id] } }),
        },
        at(category.version),
      );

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
        .patch(
          {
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
          },
          at(category.version),
        );
      expect(result.error).toMatchObject({
        status: {
          "sql conflict": 409,
          "invalid attribute": 422,
          "missing category": 404,
        }[scenario],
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
      const stored = [
        before.data.image.keyThumb,
        before.data.image.keyMedium,
        before.data.image.keyLarge,
      ];
      expect(
        await db
          .select()
          .from(imageDeletionTable)
          .where(inArray(imageDeletionTable.fileKey, stored)),
      ).toEqual([]);
      for (const key of stored) {
        expect(uploads.deleteFiles).not.toHaveBeenCalledWith(
          expect.arrayContaining([key]),
        );
      }
    },
  );

  test("should not upload the new image of a stale version", async () => {
    const category = await createTestCategory({ testDb });
    const name = `${category.name} stale upload`;
    const { error } = await api
      .categories({ id: category.id })
      .patch(
        { translations: renamed(name), file: file(filePath2) },
        at(category.version + 1),
      );
    expect(error).toMatchObject({
      status: 409,
      value: { code: "VERSION_CONFLICT", version: category.version },
    });
    expect(
      uploads.uploadedFiles.filter((uploaded) =>
        uploaded.name.startsWith(`${name.replaceAll(" ", "-")}-`),
      ),
    ).toEqual([]);
  });

  test.each([false, true])(
    "should delete old upload keys after replacement with attributes: %s",
    async (withAttributes) => {
      const category = await createTestCategory({ testDb });
      const before = await api
        .categories({ id: category.id })
        .get({ query: { locale: LOCALE } });
      expectDefined(before.data);
      const result = await api.categories({ id: category.id }).patch(
        {
          translations: renamed(category.name),
          file: file(filePath2),
          ...(withAttributes && {
            attributes: {
              create: [
                { translations: named("origin"), values: valuesOf(["france"]) },
              ],
            },
          }),
        },
        at(category.version),
      );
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
      const replaced = [
        result.data.image.keyThumb,
        result.data.image.keyMedium,
        result.data.image.keyLarge,
      ];
      expect(await queuedImages(replaced)).toEqual([]);
      for (const key of replaced) {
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
    const { data, error } = await api.categories({ id: category.id }).patch(
      {
        translations: renamed(name),
        values: {
          delete: attribute.values
            .slice(0, scenario.deleted)
            .map(({ id }) => id),
          create: scenario.created.map((text) => newValue(attribute.id, text)),
        },
      },
      at(category.version),
    );
    if (scenario.valid) {
      expect(data).toMatchObject({ id: category.id, name: fr(name) });
      expect(
        (await storedValues(attribute.id)).map(({ value }) => value),
      ).toEqual(
        expect.arrayContaining([
          ...attribute.values.slice(scenario.deleted).map(({ value }) => value),
          ...scenario.created,
        ]),
      );
    } else {
      expect(error).toMatchObject({
        status: 409,
        value: {
          code: "ATTRIBUTE_VALUE_LAST_VALUE",
          field: "values.delete",
          ids: [attribute.id],
        },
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

    const rejected = await api.categories({ id: category.id }).patch(
      {
        translations: renamed(`${category.name} renamed`),
        attributes: { delete: [attribute.id, otherAttribute.id] },
      },
      at(category.version),
    );
    expect(rejected.error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            {
              code: "CATEGORY_ATTRIBUTE_NOT_FOUND",
              ids: [otherAttribute.id],
            },
          ],
        },
      },
    });
    expect(await categoryName(category.id)).toBe(category.name);
    expect(
      await db.query.attribute.findFirst({ where: { id: attribute.id } }),
    ).toBeDefined();
    expect(
      await db.query.attribute.findFirst({ where: { id: otherAttribute.id } }),
    ).toBeDefined();

    const result = await api
      .categories({ id: category.id })
      .patch({ attributes: { delete: [attribute.id] } }, at(category.version));
    expect(result.data).toMatchObject({ id: category.id, attributes: [] });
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
    const saved = await api.categories({ id: category.id }).patch(
      {
        translations: renamed(renamedCategory),
        attributes: {
          update: [
            { id: first.id, translations: renamed("renamed first") },
            { id: second.id, translations: renamed("renamed second") },
          ],
        },
      },
      at(category.version),
    );
    expectDefined(saved.data);
    expect(await attributeName(first.id)).toBe("renamed first");
    expect(await storedValues(first.id)).toEqual(
      expect.arrayContaining(first.values),
    );
    expect(await attributeName(second.id)).toBe("renamed second");
    expect(await attributeName(untouched.id)).toBe(untouched.name);

    const conflict = await api.categories({ id: category.id }).patch(
      {
        translations: renamed(`${category.name} conflict`),
        attributes: {
          update: [
            { id: first.id, translations: renamed("rollback name") },
            { id: second.id, translations: renamed(untouched.name) },
          ],
        },
      },
      at(saved.data.version),
    );
    expect(conflict.error).toMatchObject({
      status: 409,
      value: { code: "ATTRIBUTE_NAME_ALREADY_EXISTS" },
    });
    expect(await categoryName(category.id)).toBe(renamedCategory);
    expect(await attributeName(first.id)).toBe("renamed first");
    expect(await attributeName(second.id)).toBe("renamed second");
  });

  test("should create attributes with their first values atomically", async () => {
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
    const result = await api
      .categories({ id: category.id })
      .patch(
        { translations: renamed(name), attributes: { create: input } },
        at(category.version),
      );
    expectDefined(result.data);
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

    const rejected = await api.categories({ id: category.id }).patch(
      {
        translations: renamed(`${category.name} rejected`),
        attributes: {
          create: [
            { translations: named("blocked"), values: valuesOf(["sample"]) },
          ],
          delete: [Bun.randomUUIDv7()],
        },
      },
      at(result.data.version),
    );
    expect(rejected.error).toMatchObject({
      status: 422,
      value: { code: "PATCH_REJECTED" },
    });

    const duplicated = await api.categories({ id: category.id }).patch(
      {
        attributes: {
          create: [
            {
              translations: named("rollback"),
              values: valuesOf(["duplicate", "duplicate"]),
            },
          ],
        },
      },
      at(result.data.version),
    );
    expect(duplicated.error).toMatchObject({
      status: 422,
      value: { detail: "Attribute values must be unique in each language" },
    });

    const taken = await api.categories({ id: category.id }).patch(
      {
        attributes: {
          create: [
            { translations: named("origin"), values: valuesOf(["sample"]) },
          ],
        },
      },
      at(result.data.version),
    );
    expect(taken.error).toMatchObject({
      status: 409,
      value: { code: "ATTRIBUTE_NAME_ALREADY_EXISTS" },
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
    const result = await api.categories({ id: category.id }).patch(
      {
        translations: renamed(name),
        values: {
          create: [newValue(attribute.id, "added")],
          update: [{ id: relabeled.id, translations: renamed("renamed") }],
          delete: [deleted.id],
        },
      },
      at(category.version),
    );
    expectDefined(result.data);
    expect(result.data).toMatchObject({ id: category.id, name: fr(name) });
    expect(await attributeName(attribute.id)).toBe(attribute.name);
    const stored = await storedValues(attribute.id);
    expect(stored).toHaveLength(3);
    expect(stored).toEqual(
      expect.arrayContaining([
        { ...relabeled, value: "renamed", updatedAt: expect.any(Date) },
        retained,
        {
          id: expect.any(String),
          organizationId: category.organizationId,
          attributeId: attribute.id,
          value: "added",
          createdAt: expect.any(Date),
          updatedAt: expect.any(Date),
        },
      ]),
    );
    const conflict = await api.categories({ id: category.id }).patch(
      {
        translations: renamed(`${category.name} conflict`),
        values: {
          create: [newValue(attribute.id, "rollback")],
          update: [{ id: relabeled.id, translations: renamed(retained.value) }],
        },
      },
      at(result.data.version),
    );
    expect(conflict.error).toMatchObject({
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
    const renamedOnly = await api
      .categories({ id: category.id })
      .patch(
        { translations: renamed(`${category.name} kept image`) },
        at(category.version),
      );
    expectDefined(renamedOnly.data);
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

    const replaced = await api
      .categories({ id: category.id })
      .patch({ file: file(filePath2) }, at(renamedOnly.data.version));
    expectDefined(replaced.data);
    expect(replaced.data).toMatchObject({
      id: category.id,
      version: renamedOnly.data.version + 1,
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
    const rejected = await api.categories({ id: category.id }).patch(
      {
        file: file(filePath1),
        attributes: { delete: [Bun.randomUUIDv7()] },
      },
      at(replaced.data.version),
    );
    expect(rejected.error).toMatchObject({ status: 422 });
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
      .patch(
        {
          translations: renamed(`${category.name} updated`),
          attributes: {
            create: [
              {
                translations: named("new attribute"),
                values: valuesOf(["new value"]),
              },
            ],
            update: [
              { id: changed.id, translations: renamed("updated attribute") },
            ],
            delete: [deleted.id],
          },
          values: {
            create: [newValue(changed.id, "added value")],
            update: [
              { id: renamedValue.id, translations: renamed("renamed value") },
            ],
            delete: [deletedValue.id],
          },
        },
        at(category.version),
      );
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
    const valueIds = updated.values.map(({ id }) => id);
    expect(updated).toMatchObject({
      name: fr("updated attribute"),
      values: expect.arrayContaining([
        expect.objectContaining({ value: fr("added value") }),
        expect.objectContaining({
          id: renamedValue.id,
          value: fr("renamed value"),
        }),
      ]),
    });
    expect(valueIds).not.toContain(deletedValue.id);
    for (const { createdAt, updatedAt } of [updated, result]) {
      const elapsed = updatedAt.getTime() - createdAt.getTime();
      expect(elapsed).toBeGreaterThanOrEqual(0);
      expect(elapsed).toBeLessThan(60_000);
    }
    expect(result.attributes).toHaveLength(3);

    const { data: empty } = await api
      .categories({ id: category.id })
      .patch(
        { attributes: { delete: result.attributes.map(({ id }) => id) } },
        at(result.version),
      );
    expect(empty).toMatchObject({
      id: category.id,
      attributes: [],
    });
  });

  test("should let one of two patches of the same version through", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 1,
      attributeValueCount: 2,
    });
    const [attribute] = category.attributes;
    expectDefined(attribute);
    const results = await Promise.all(
      attribute.values.map(({ id }) =>
        api
          .categories({ id: category.id })
          .patch({ values: { delete: [id] } }, at(category.version)),
      ),
    );
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409]);
    expect(results.find(({ status }) => status === 409)?.error).toMatchObject({
      status: 409,
      value: { code: "VERSION_CONFLICT", version: category.version + 1 },
    });
    expect(
      await db.$count(
        attributeValueTable,
        eq(attributeValueTable.attributeId, attribute.id),
      ),
    ).toBe(1);
  });

  test("should update a created category through its returned version", async () => {
    const category = await api.categories.post({
      translations: named("multi ops category"),
      file: file(filePath1),
      attributes: [
        { translations: named("couleur"), values: valuesOf(["noir"]) },
        { translations: named("taille"), values: valuesOf(["small"]) },
        { translations: named("poids"), values: valuesOf(["cent grammes"]) },
      ],
    });
    expectDefined(category.data);
    expect(category.data).toMatchObject({ version: 1 });
    const attributeToUpdate = category.data.attributes.find(
      (attribute) => attribute.name[LOCALE] === "couleur",
    );
    const attributeToDelete = category.data.attributes.find(
      (attribute) => attribute.name[LOCALE] === "poids",
    );
    expectDefined(attributeToUpdate);
    expectDefined(attributeToDelete);

    const { data, status } = await api
      .categories({ id: category.data.id })
      .patch(
        {
          translations: renamed("multi ops renamed"),
          file: file(filePath2),
          attributes: {
            create: [
              {
                translations: named("origine"),
                values: valuesOf(["france", "inde"]),
              },
            ],
            update: [
              { id: attributeToUpdate.id, translations: renamed("color") },
            ],
            delete: [attributeToDelete.id],
          },
        },
        at(category.data.version),
      );

    expect(status).toBe(200);
    expectDefined(data);
    expect(data).toMatchObject({ name: fr("multi ops renamed"), version: 2 });
    expect(data.image.keyThumb).not.toBe(category.data.image.keyThumb);
    expect(data.attributes).toHaveLength(3);
    expect(
      data.attributes.find(({ id }) => id === attributeToUpdate.id)?.name,
    ).toEqual(fr("color"));
    expect(
      data.attributes.find((attribute) => attribute.name[LOCALE] === "origine")
        ?.values,
    ).toHaveLength(2);
    expect(
      data.attributes.find(({ id }) => id === attributeToDelete.id),
    ).toBeUndefined();
    expect(
      await db.$count(
        attributeValueTable,
        eq(attributeValueTable.attributeId, attributeToDelete.id),
      ),
    ).toBe(0);
  });

  test("should move a value's name to a sibling value of another attribute", async () => {
    const category = await createTestCategory({
      testDb,
      attributeCount: 2,
      attributeValueCount: 1,
    });
    const [first, second] = category.attributes;
    expectDefined(first?.values[0]);
    expectDefined(second?.values[0]);
    const { data } = await api.categories({ id: category.id }).patch(
      {
        values: {
          create: [
            newValue(first.id, "shared label"),
            newValue(second.id, "shared label"),
          ],
          delete: [first.values[0].id],
        },
      },
      at(category.version),
    );
    expectDefined(data);
    expect((await storedValues(first.id)).map(({ value }) => value)).toEqual([
      "shared label",
    ]);
    expect(
      (await storedValues(second.id)).map(({ value }) => value).sort(),
    ).toEqual([second.values[0].value, "shared label"].sort());
  });
});
