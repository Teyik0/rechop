import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { categoryRouter } from "@rechop/server/modules/categories";
import { eq, notExists } from "drizzle-orm";

import {
  attributeTable,
  attributeTranslationTable,
  categoryTable,
  categoryTranslationTable,
} from "../../drizzle/schema";
import type * as CategoryModel from "../../src/modules/categories/model";
import { testDb } from "../setup";
import {
  createSessionCookie,
  expectDefined,
  file,
  LOCALE,
  named,
  randomLowerString,
} from "../utils/helper";
import { api, filePath1, queuedImages, uploads } from "./setup";

const { db } = testDb;

const fr = (text: string) => ({ [LOCALE]: text });
const attribute = (name: string, values: string[]) => ({
  translations: named(name),
  values: values.map((value) => ({ translations: named(value) })),
});

describe.concurrent("category POST", () => {
  test("should type the access errors next to the imageCleanup macro", async () => {
    const body = {
      translations: named("access errors"),
      file: file(filePath1),
    };
    const [anonymous, user] = await Promise.all([
      treaty(categoryRouter).categories.post(body),
      treaty(categoryRouter, {
        headers: { cookie: await createSessionCookie(testDb, "customer") },
      }).categories.post(body),
    ]);
    expect(anonymous.error?.status).toBe(401);
    expect(user.error?.status).toBe(403);
    if (anonymous.error?.status === 401 && user.error?.status === 403) {
      expect([anonymous.error.value.title, user.error.value.title]).toEqual([
        "Unauthorized",
        "Forbidden",
      ]);
    }
  });

  test("should return nested values with timestamps", async () => {
    const specs: [string, string[]][] = [
      ["couleur", ["rouge", "jaune"]],
      ["format", ["poudre"]],
    ];
    const { data, status } = await api.categories.post({
      translations: named("nested values output"),
      file: file(filePath1),
      attributes: specs.map(([name, values]) => attribute(name, values)),
    });

    expect(status).toBe(201);
    expectDefined(data);
    expect(data.attributes).toHaveLength(specs.length);

    expect(data.attributes).toEqual(
      expect.arrayContaining(
        specs.map(([name, values]) => ({
          id: expect.any(String),
          name: fr(name),
          createdAt: expect.any(Date),
          updatedAt: expect.any(Date),
          values: expect.arrayContaining(
            values.map((value) => ({
              id: expect.any(String),
              value: fr(value),
              createdAt: expect.any(Date),
              updatedAt: expect.any(Date),
            })),
          ),
        })),
      ),
    );
  });

  test.each([
    {
      name: "category duplicate values",
      attributes: [attribute("rollback color", ["red", "red"])],
    },
    {
      name: "category duplicate names",
      attributes: [
        attribute("rollback color", ["red"]),
        attribute("rollback color", ["blue"]),
      ],
    },
  ] satisfies { name: string; attributes: CategoryModel.postAttribute }[])(
    "should reject duplicate attributes or values before inserting: $name",
    async ({ name, attributes }) => {
      const result = await api.categories.post({
        translations: named(name),
        file: file(filePath1),
        attributes,
      });

      expect(result.error).toMatchObject({ status: 422 });
      expect(
        await db.$count(
          categoryTranslationTable,
          eq(categoryTranslationTable.name, name),
        ),
      ).toBe(0);
      expect(
        uploads.uploadedFiles.filter((upload) =>
          upload.name.startsWith(`${name.replaceAll(" ", "-")}-`),
        ),
      ).toEqual([]);
      expect(
        await db.$count(
          attributeTranslationTable,
          eq(attributeTranslationTable.name, "rollback color"),
        ),
      ).toBe(0);
      const [orphanCategories, orphanAttributes] = await Promise.all([
        db.$count(
          categoryTable,
          notExists(
            db
              .select({ id: categoryTranslationTable.categoryId })
              .from(categoryTranslationTable)
              .where(eq(categoryTranslationTable.categoryId, categoryTable.id)),
          ),
        ),
        db.$count(
          attributeTable,
          notExists(
            db
              .select({ id: attributeTranslationTable.attributeId })
              .from(attributeTranslationTable)
              .where(
                eq(attributeTranslationTable.attributeId, attributeTable.id),
              ),
          ),
        ),
      ]);
      expect([orphanCategories, orphanAttributes]).toEqual([0, 0]);
    },
  );

  test.each([false, true])(
    "should return the same category from POST and GET with attributes: %s",
    async (withAttributes) => {
      const { data, status } = await api.categories.post({
        translations: named(
          withAttributes
            ? "category response with attributes"
            : "category response without attributes",
        ),
        file: file(filePath1),
        ...(withAttributes && {
          attributes: [attribute("origin", ["france"])],
        }),
      });
      expect(status).toBe(201);
      expectDefined(data);
      const stored = await api
        .categories({ id: data.id })
        .get({ query: { locale: LOCALE } });
      expect(stored.data).toEqual(data);
    },
  );

  test("should create a new category without attributes", async () => {
    const name = "test category";
    const { data, status } = await api.categories.post({
      translations: named(name),
      file: file(filePath1),
    });

    expect(status).toBe(201);
    expectDefined(data);
    expect(data.name).toEqual(fr(name));
    expect(data.image).toMatchObject({
      id: expect.any(String),
      keyThumb: expect.any(String),
      keyMedium: expect.any(String),
      keyLarge: expect.any(String),
      urlThumb: expect.any(String),
      urlMedium: expect.any(String),
      urlLarge: expect.any(String),
      position: 0,
    });
    expect(data.attributes).toEqual([]);
  });

  test("should create a new category with accent", async () => {
    const name = "épices";
    const { data, status } = await api.categories.post({
      translations: named(name),
      file: file(filePath1),
    });

    expect(status).toBe(201);
    expectDefined(data);
    expect(data.name).toEqual(fr(name));
  });

  test("should error if name is already taken", async () => {
    const bunfile = file(filePath1);
    const category = await api.categories.post({
      translations: named("other category"),
      file: bunfile,
    });
    expectDefined(category.data);
    expect(category.status).toBe(201);

    const { error } = await api.categories.post({
      translations: named("other category"),
      file: bunfile,
    });

    expect(error).toMatchObject({
      status: 409,
      value: {
        code: "CATEGORY_NAME_ALREADY_EXISTS",
        detail: "A category with this name already exists",
      },
    });
    expect(
      uploads.uploadedFiles.filter(({ name }) =>
        name.startsWith("other-category-"),
      ),
    ).toHaveLength(3);
  });

  test("should create a name once under concurrency", async () => {
    const name = "raced category";
    const results = await Promise.all(
      [1, 2].map(() =>
        api.categories.post({
          translations: named(name),
          file: file(filePath1),
        }),
      ),
    );
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);

    const image = results.find(({ data }) => data)?.data?.image;
    expectDefined(image);
    const orphans = uploads.uploadedFiles
      .filter((uploaded) => uploaded.name.startsWith("raced-category-"))
      .map(({ customId }) => customId as string)
      .filter(
        (key) =>
          ![image.keyThumb, image.keyMedium, image.keyLarge].includes(key),
      );
    expect(await queuedImages(orphans)).toEqual(
      orphans.sort().map((fileKey) => ({ fileKey, attempts: 0 })),
    );
  });

  test.each([
    ["an uppercase letter", "Hello"],
    ["a symbol", "hello world!"],
    ["a curly apostrophe", "crème d’épices"],
    ["a word that starts with a mark", "épices 'maison"],
    ["an uppercase letter of another script", "Специи"],
    ["only combining marks", "\u034F\u034F\u034F"],
  ])("should reject a name with %s", async (_, name) => {
    const { error } = await api.categories.post({
      translations: named(name),
      file: file(filePath1),
    });

    expect(error).toMatchObject({ status: 422 });
  });

  test.each([
    ["специи", "размер", "100 грамм"],
    ["香辛料", "内容量", "100 グラム"],
    ["توابل", "حجم", "١٠٠ غرام"],
    ["plats de l'inde", "taille no. 2", "1l"],
  ])(
    "should accept %s, its attribute and value in any script",
    async (name, attributeName, value) => {
      const { data, status } = await api.categories.post({
        translations: named(`${name} ${randomLowerString(8)}`),
        file: file(filePath1),
        attributes: [attribute(attributeName, [value])],
      });

      expect(status).toBe(201);
      expect(data?.attributes[0]?.values[0]?.value[LOCALE]).toBe(value);
    },
  );

  test("should reject a name without any language", async () => {
    const { error } = await api.categories.post({
      translations: [],
      file: file(filePath1),
    });

    expect(error).toMatchObject({ status: 422 });
  });

  test("should reject the same language twice", async () => {
    const { error } = await api.categories.post({
      translations: [...named("twice language"), ...named("deux langues")],
      file: file(filePath1),
    });

    expect(error).toMatchObject({
      status: 422,
      value: {
        property: "/translations",
        detail: `Each language comes once: "${LOCALE}" is sent twice.`,
      },
    });
  });

  test.each(["FR", "fra", "f"])(
    "should reject the malformed language code %s",
    async (code) => {
      const { error } = await api.categories.post({
        translations: [
          ...named("malformed language"),
          { locale: code, name: "malformed language" } as never,
        ],
        file: file(filePath1),
      });

      expect(error).toMatchObject({
        status: 422,
        value: {
          property: "/translations/1/locale",
          detail: expect.stringContaining("Use one of ar, ca,"),
        },
      });
    },
  );

  test("should reject a language not added to the shop", async () => {
    const { error } = await api.categories.post({
      translations: [
        ...named("unknown language"),
        { locale: "nl", name: "unknown language" },
      ],
      file: file(filePath1),
    });

    expect(error).toMatchObject({
      status: 422,
      value: {
        code: "TRANSLATION_LOCALE_NOT_FOUND",
        field: "translations",
        locales: ["nl"],
      },
    });
  });

  test("should create a new category with single attribute", async () => {
    const name = "vêtements";
    const { data, status } = await api.categories.post({
      translations: named(name),
      file: file(filePath1),
      attributes: [attribute("taille", ["small", "medium", "large"])],
    });

    expect(status).toBe(201);
    expectDefined(data);
    expect(data.name).toEqual(fr(name));
    expect(data.attributes).toHaveLength(1);
    expect(data.attributes[0]).toHaveProperty("id");
    expect(data.attributes[0]?.name).toEqual(fr("taille"));
    expect(data.attributes[0]).not.toHaveProperty("categoryId");
    expect(data.attributes[0]?.values.map(({ value }) => value)).toEqual(
      ["small", "medium", "large"].map(fr),
    );
  });

  test("should create a new category with multiple attributes", async () => {
    const specs: [string, string[]][] = [
      ["couleur", ["noir", "blanc", "rouge"]],
      [
        "poids",
        ["cent grammes", "deux cent cinquante grammes", "cinq cents grammes"],
      ],
      ["origine", ["france", "inde", "maroc"]],
    ];
    const { data, status } = await api.categories.post({
      translations: named("spices category"),
      file: file(filePath1),
      attributes: specs.map(([name, values]) => attribute(name, values)),
    });

    expect(status).toBe(201);
    expectDefined(data);
    expect(
      data.attributes.map(({ name, values }) => ({
        name,
        values: values.map(({ value }) => value),
      })),
    ).toEqual(
      specs.map(([name, values]) => ({
        name: fr(name),
        values: values.map(fr),
      })),
    );
  });

  test("should error if attribute name is invalid (uppercase)", async () => {
    const { error } = await api.categories.post({
      translations: named("invalid attr category"),
      file: file(filePath1),
      attributes: [attribute("Couleur", ["noir"])],
    });

    expect(error).toMatchObject({ status: 422 });
  });

  test("should error if attribute has no values", async () => {
    const { error } = await api.categories.post({
      translations: named("empty values category"),
      file: file(filePath1),
      attributes: [attribute("couleur", [])],
    });

    expect(error).toMatchObject({ status: 422 });
  });

  test.each([
    ["name", { translations: named("a".repeat(101)) }],
    [
      "attributes",
      {
        attributes: Array.from({ length: 51 }, (_, i) =>
          attribute(`attr ${"a".repeat(i + 1)}`, ["abc"]),
        ),
      },
    ],
    [
      "values",
      {
        attributes: [
          attribute(
            "couleur",
            Array.from({ length: 101 }, (_, i) => `value ${i}`),
          ),
        ],
      },
    ],
  ])("should reject out of bounds %s", async (_, body) => {
    const { error } = await api.categories.post({
      translations: named("out of bounds"),
      file: file(filePath1),
      ...body,
    });

    expect(error).toMatchObject({ status: 422 });
  });

  test("should accept attribute values with numbers", async () => {
    const { data, status } = await api.categories.post({
      translations: named("value with numbers category"),
      file: file(filePath1),
      attributes: [attribute("modèle", ["iphone 15", "galaxy s24", "pixel 8"])],
    });

    expect(status).toBe(201);
    expectDefined(data);
    expect(data.attributes[0]?.values.map(({ value }) => value)).toEqual(
      ["iphone 15", "galaxy s24", "pixel 8"].map(fr),
    );
  });
});
