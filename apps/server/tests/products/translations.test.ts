import { afterAll, beforeAll, describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { localeRouter } from "@rechop/server/modules/locales";
import type { languageCode } from "@rechop/server/modules/locales/model";
import { LANGUAGES } from "@rechop/server/modules/locales/model";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { storeRouter } from "@rechop/server/modules/stores";
import { eq } from "drizzle-orm";

import {
  attributeTranslationTable,
  attributeValueTranslationTable,
  categoryTranslationTable,
  localeTable,
} from "../../drizzle/schema";
import { priced, spiceWorldStoreId, testDb } from "../setup";
import {
  createSessionCookie,
  createTestCategory,
  expectDefined,
  expectNoDrift,
  expectSingle,
  file,
  LOCALE,
  mockUtapi,
  ownStock,
  randomLowerString,
} from "../utils/helper";
import { serveLocales } from "../utils/stores";

const ENABLED = "en" as const;
const MISSING_CATALOG = /\d+ products, \d+ categories/u;
const DISABLED = "de" as const;

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const api = treaty(productsRouter, { headers });
const anyone = treaty(storeRouter).stores({ storeId: spiceWorldStoreId });
const filePath = `${import.meta.dir}/../public/cumin.webp`;

beforeAll(async () => {
  await testDb.db.insert(localeTable).values([
    { code: ENABLED, searchConfig: "english", enabled: true },
    { code: DISABLED, searchConfig: "german" },
  ]);
  await serveLocales(testDb, spiceWorldStoreId, [ENABLED]);
});

const bilingualCategory = async () => {
  const category = await createTestCategory({
    testDb,
    attributeCount: 1,
    attributeValueCount: 1,
  });
  await testDb.db.transaction(async (tx) => {
    await tx.insert(categoryTranslationTable).values({
      categoryId: category.id,
      locale: ENABLED,
      name: `english ${category.name}`,
    });
    await tx.insert(attributeTranslationTable).values(
      category.attributes.map((attribute) => ({
        attributeId: attribute.id,
        categoryId: category.id,
        locale: ENABLED,
        name: `english ${attribute.name}`,
      })),
    );
    await tx.insert(attributeValueTranslationTable).values(
      category.attributes.flatMap((attribute) =>
        attribute.values.map((value) => ({
          attributeValueId: value.id,
          attributeId: attribute.id,
          locale: ENABLED,
          value: `english ${value.value}`,
        })),
      ),
    );
  });
  return category;
};

const words = () => ({
  fr: `epice ${randomLowerString(8)}`,
  en: `spice ${randomLowerString(8)}`,
});

const create = async (
  translations: { locale: languageCode; name: string; description: string }[],
) => {
  const category = await bilingualCategory();
  return await api.products.post({
    translations,
    status: "PUBLISHED",
    categoryId: category.id,
    ...ownStock([
      {
        prices: priced(1000),
        inventory: { quantity: 5 },
        attributeValueIds: [],
      },
    ]),
    images: [{ position: 0, file: file(filePath) }],
  });
};

const bilingual = async () => {
  const names = words();
  const { data } = await create([
    { locale: LOCALE, name: names.fr, description: "description française" },
    { locale: ENABLED, name: names.en, description: "english description" },
  ]);
  expectSingle(data);
  return { product: data, names };
};

describe.concurrent("Product translations", () => {
  it("stores every language and serves each one to the public", async () => {
    const { product, names } = await bilingual();
    expect(product.translations).toEqual({
      [LOCALE]: {
        name: names.fr,
        slug: names.fr.replaceAll(" ", "-"),
        description: "description française",
      },
      [ENABLED]: {
        name: names.en,
        slug: names.en.replaceAll(" ", "-"),
        description: "english description",
      },
    });
    expect(product.category.name[ENABLED]).toStartWith("english ");

    const [english, french] = await Promise.all([
      anyone.products({ id: product.id }).get({ query: { locale: ENABLED } }),
      anyone.products
        .slug({ slug: names.fr.replaceAll(" ", "-") })
        .get({ query: { locale: LOCALE } }),
    ]);
    expect(english.data).toMatchObject({
      name: names.en,
      slug: names.en.replaceAll(" ", "-"),
      description: "english description",
      category: { name: product.category.name[ENABLED] },
    });
    expect(french.data).toMatchObject({ id: product.id, name: names.fr });
  });

  it("serves a category, its attributes and values in each language", async () => {
    const category = await bilingualCategory();
    const [attribute] = category.attributes;
    expectDefined(attribute?.values[0]);
    const [english, french] = await Promise.all(
      [ENABLED, LOCALE].map(
        async (locale) =>
          await anyone
            .categories({ id: category.id })
            .get({ query: { locale } }),
      ),
    );
    expect(english?.data).toMatchObject({
      name: `english ${category.name}`,
      attributes: [
        {
          name: `english ${attribute.name}`,
          values: [{ value: `english ${attribute.values[0].value}` }],
        },
      ],
    });
    expect(french?.data).toMatchObject({
      name: category.name,
      attributes: [
        {
          name: attribute.name,
          values: [{ value: attribute.values[0].value }],
        },
      ],
    });
  });

  it("refuses to enable a language until the whole catalog is translated", async () => {
    await bilingual();
    const code = "it";
    await testDb.db
      .insert(localeTable)
      .values({ code, searchConfig: "italian" });
    const { error } = await treaty(localeRouter, { headers })
      .locales({ code })
      .patch({ enabled: true });
    expect(error).toMatchObject({
      status: 409,
      value: {
        code: "LOCALE_INCOMPLETE",
        detail: expect.stringMatching(MISSING_CATALOG),
        missing: { products: expect.any(Number) },
      },
    });
    expect(
      await testDb.db
        .select({ enabled: localeTable.enabled })
        .from(localeTable)
        .where(eq(localeTable.code, code)),
    ).toEqual([{ enabled: false }]);
  });

  it("rejects a product missing an enabled language", async () => {
    const { error } = await create([
      {
        locale: LOCALE,
        name: words().fr,
        description: "seulement en français",
      },
    ]);
    expect(error).toMatchObject({
      status: 422,
      value: { code: "TRANSLATION_MISSING" },
    });
  });

  it("rejects a language that is not added to the shop", async () => {
    const names = words();
    const { error } = await create([
      { locale: LOCALE, name: names.fr, description: "français" },
      { locale: ENABLED, name: names.en, description: "english" },
      {
        locale: "nl",
        name: `nl ${randomLowerString(8)}`,
        description: "unknown",
      },
    ]);
    expect(error).toMatchObject({
      status: 422,
      value: {
        code: "TRANSLATION_LOCALE_NOT_FOUND",
        field: "translations",
        locales: ["nl"],
        detail:
          'This store has no "nl" language. Use a code from list_languages, or add the language with add_language first.',
      },
    });
  });

  it("rejects a code that is not a language and lists the valid ones", async () => {
    const { product, names } = await bilingual();
    const { error } = await api.products({ id: product.id }).patch(
      {
        translations: {
          create: [
            { locale: "zz", name: names.fr, description: "unknown" } as never,
          ],
        },
      },
      { headers: { "x-version": product.version } },
    );
    expect(error).toMatchObject({
      status: 422,
      value: {
        property: "/translations/create/0/locale",
        detail: `Use one of ${Object.keys(LANGUAGES).join(", ")}.`,
      },
    });
  });

  it("rejects the same language twice in a new product", async () => {
    const names = words();
    const { error } = await create([
      { locale: LOCALE, name: names.fr, description: "français" },
      { locale: LOCALE, name: names.en, description: "encore" },
    ]);
    expect(error).toMatchObject({
      status: 422,
      value: {
        property: "/translations",
        detail: 'Each language comes once: "fr" is sent twice.',
      },
    });
  });

  it("rejects a field a translation does not have", async () => {
    const { product } = await bilingual();
    const { error } = await api.products({ id: product.id }).patch(
      {
        translations: {
          update: [{ locale: LOCALE, name: words().fr, slug: "x" } as never],
        },
      },
      { headers: { "x-version": product.version } },
    );
    expect(error).toMatchObject({
      status: 422,
      value: {
        property: "/translations/update/0/slug",
        detail:
          "There is no field slug in /translations/update/0: send only the fields this route documents.",
      },
    });
  });

  it.each([
    ["перец", 201],
    ["黒胡椒", 201],
    ["カレー", 201],
    ["\u034F\u034F\u034F", 422],
    ["मिर्च", 201],
    ["Перец", 422],
  ])(
    "names a product %s in any script, lowercase only",
    async (name, expected) => {
      const names = words();
      const { status } = await create([
        { locale: LOCALE, name: names.fr, description: "français" },
        { locale: ENABLED, name: names.en, description: "english" },
        {
          locale: DISABLED,
          name: `${name} ${randomLowerString(8)}`,
          description: "any script",
        },
      ]);
      expect(status).toBe(expected);
    },
  );

  it("rejects adding a language that is not added to the shop", async () => {
    const { product } = await bilingual();
    const { error } = await api.products({ id: product.id }).patch(
      {
        translations: {
          create: [
            {
              locale: "nl",
              name: `nl ${randomLowerString(8)}`,
              description: "unknown",
            },
          ],
        },
      },
      { headers: { "x-version": product.version } },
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
  });

  it("rejects creating a language the product already has", async () => {
    const { product } = await bilingual();
    const { error } = await api.products({ id: product.id }).patch(
      {
        translations: {
          create: [{ locale: ENABLED, name: words().en, description: "again" }],
        },
      },
      { headers: { "x-version": product.version } },
    );
    expect(error).toMatchObject({
      status: 409,
      value: {
        code: "TRANSLATION_ALREADY_EXISTS",
        detail:
          'This product already has a "en" translation. Send it under update to change it.',
      },
    });
  });

  it.each([
    ["update", { update: [{ locale: DISABLED, description: "neu" }] }],
    ["delete", { delete: [DISABLED] }],
  ] satisfies [string, ProductModel.productTranslationEdits][])(
    "rejects %s on a language the product does not have",
    async (_, translations) => {
      const { product } = await bilingual();
      const { error } = await api
        .products({ id: product.id })
        .patch({ translations }, { headers: { "x-version": product.version } });
      expect(error).toMatchObject({
        status: 422,
        value: {
          code: "PATCH_REJECTED",
          details: {
            problems: [
              {
                field: "translations",
                code: "TRANSLATION_NOT_FOUND",
                locales: ["de"],
                detail:
                  'This product has no "de" translation to update or delete. Send it under create to add it.',
              },
            ],
          },
        },
      });
    },
  );

  it("rejects one language in two operations", async () => {
    const { product } = await bilingual();
    const { error } = await api.products({ id: product.id }).patch(
      {
        translations: {
          update: [{ locale: ENABLED, description: "changed" }],
          delete: [ENABLED],
        },
      },
      { headers: { "x-version": product.version } },
    );
    expect(error).toMatchObject({
      status: 422,
      value: {
        property: "/translations",
        detail:
          'A language comes once across create, update and delete: "en" is sent more than once.',
      },
    });
  });

  it("rejects an update that changes no field", async () => {
    const { product } = await bilingual();
    const { error } = await api
      .products({ id: product.id })
      .patch(
        { translations: { update: [{ locale: ENABLED }] } },
        { headers: { "x-version": product.version } },
      );
    expect(error).toMatchObject({
      status: 422,
      value: {
        property: "/translations/update/0",
        detail: "Send locale with at least one of name, description.",
      },
    });
  });

  it("keeps a disabled language optional and removable, never an enabled one", async () => {
    const { product } = await bilingual();
    const german = {
      name: `gewurz ${randomLowerString(8)}`,
      description: "deutsch",
    };
    const { data: added } = await api
      .products({ id: product.id })
      .patch(
        { translations: { create: [{ locale: DISABLED, ...german }] } },
        { headers: { "x-version": product.version } },
      );
    expectDefined(added);
    expect(added.translations[DISABLED]).toMatchObject(german);

    const { error } = await api
      .products({ id: product.id })
      .patch(
        { translations: { delete: [ENABLED] } },
        { headers: { "x-version": added.version } },
      );
    expect(error).toMatchObject({
      status: 409,
      value: { code: "TRANSLATION_REQUIRED" },
    });

    const { data: removed } = await api
      .products({ id: product.id })
      .patch(
        { translations: { delete: [DISABLED] } },
        { headers: { "x-version": added.version } },
      );
    expectDefined(removed);
    expect(Object.keys(removed.translations).sort()).toEqual(
      [ENABLED, LOCALE].sort(),
    );
  });

  it("edits one field of one language and keeps the others", async () => {
    const { product, names } = await bilingual();
    const { data } = await api.products({ id: product.id }).patch(
      {
        translations: {
          update: [{ locale: ENABLED, description: "a new description" }],
        },
      },
      { headers: { "x-version": product.version } },
    );
    expectDefined(data);
    expect(data.translations).toEqual({
      ...product.translations,
      [ENABLED]: {
        name: names.en,
        slug: names.en.replaceAll(" ", "-"),
        description: "a new description",
      },
    });
  });

  it("needs every field for a new language", async () => {
    const { product } = await bilingual();
    const { error } = await api.products({ id: product.id }).patch(
      {
        translations: {
          create: [
            { locale: DISABLED, name: `neu ${randomLowerString(8)}` } as never,
          ],
        },
      },
      { headers: { "x-version": product.version } },
    );
    expect(error).toMatchObject({
      status: 422,
      value: {
        property: "/translations/create/0/description",
        detail: "Write a description, up to 5000 characters.",
      },
    });
  });

  it("refuses a description of blank characters", async () => {
    const { product } = await bilingual();
    const { error } = await api.products({ id: product.id }).patch(
      {
        translations: { update: [{ locale: LOCALE, description: " \n\t " }] },
      },
      { headers: { "x-version": product.version } },
    );
    expect(error).toMatchObject({
      status: 422,
      value: {
        property: "/translations/update/0/description",
        detail: "Write a description, up to 5000 characters.",
      },
    });
  });

  it("redirects an old slug to the renamed product, per language", async () => {
    const { product, names } = await bilingual();
    const renamed = `renomme ${randomLowerString(8)}`;
    const { data } = await api
      .products({ id: product.id })
      .patch(
        { translations: { update: [{ locale: LOCALE, name: renamed }] } },
        { headers: { "x-version": product.version } },
      );
    expectDefined(data);
    const oldSlug = names.fr.replaceAll(" ", "-");
    const [moved, elsewhere] = await Promise.all([
      anyone.products
        .slug({ slug: oldSlug })
        .get({ query: { locale: LOCALE } }),
      anyone.products
        .slug({ slug: oldSlug })
        .get({ query: { locale: ENABLED } }),
    ]);
    expect(moved.data).toMatchObject({
      id: product.id,
      slug: renamed.replaceAll(" ", "-"),
      description: "description française",
    });
    expect(elsewhere.error).toMatchObject({ status: 404 });
  });

  it("finds a product by its slug in another language", async () => {
    const { product, names } = await bilingual();
    const { data } = await anyone.products
      .slug({ slug: names.fr.replaceAll(" ", "-") })
      .get({ query: { locale: ENABLED } });
    expect(data).toMatchObject({
      id: product.id,
      name: names.en,
      slug: names.en.replaceAll(" ", "-"),
    });
  });

  it("finds the published product when a draft shares its slug in another language", async () => {
    const shared = `epice ${randomLowerString(8)}`;
    const { product: draft } = await bilingual();
    const { data: hidden } = await api.products({ id: draft.id }).patch(
      {
        status: "DRAFT",
        translations: {
          create: [{ locale: DISABLED, name: shared, description: "deutsch" }],
        },
      },
      { headers: { "x-version": draft.version } },
    );
    expectDefined(hidden);
    const { data: published } = await create([
      { locale: LOCALE, name: shared, description: "description française" },
      {
        locale: ENABLED,
        name: `spice ${randomLowerString(8)}`,
        description: "english",
      },
    ]);
    expectSingle(published);
    const { data } = await anyone.products
      .slug({ slug: shared.replaceAll(" ", "-") })
      .get({ query: { locale: ENABLED } });
    expect(data).toMatchObject({ id: published.id });
  });

  it("gives an old slug back to a new product", async () => {
    const { product, names } = await bilingual();
    const { data: renamed } = await api.products({ id: product.id }).patch(
      {
        translations: {
          update: [{ locale: LOCALE, name: `renomme ${randomLowerString(8)}` }],
        },
      },
      { headers: { "x-version": product.version } },
    );
    expectDefined(renamed);
    const { data: reused } = await create([
      { locale: LOCALE, name: names.fr, description: "reprend le nom" },
      { locale: ENABLED, name: words().en, description: "takes the name back" },
    ]);
    expectDefined(reused);
    const { data } = await anyone.products
      .slug({ slug: names.fr.replaceAll(" ", "-") })
      .get({ query: { locale: LOCALE } });
    expect(data).toMatchObject({ id: reused.id });
  });

  it("keeps a name unique within one language only, even under concurrent writes", async () => {
    const shared = `partage ${randomLowerString(8)}`;
    const results = await Promise.all(
      [0, 1].map(
        async () =>
          await create([
            { locale: LOCALE, name: shared, description: "même nom" },
            { locale: ENABLED, name: words().en, description: "same name" },
          ]),
      ),
    );
    expect(results.map(({ status }) => status).sort()).toEqual([201, 409]);
    expect(results.find(({ error }) => error)?.error).toMatchObject({
      value: { code: "PRODUCT_NAME_ALREADY_EXISTS" },
    });

    const crossed = await create([
      { locale: LOCALE, name: words().fr, description: "autre nom" },
      {
        locale: ENABLED,
        name: shared,
        description: "the french name, in english",
      },
    ]);
    expect(crossed.status).toBe(201);
  });

  it("searches the names of the requested language", async () => {
    const { product, names } = await bilingual();
    const englishWord = names.en.split(" ")[1] as string;
    const [english, french] = await Promise.all([
      anyone.products.get({ query: { locale: ENABLED, name: englishWord } }),
      anyone.products.get({ query: { locale: LOCALE, name: englishWord } }),
    ]);
    expect(english.data?.map(({ id }) => id)).toEqual([product.id]);
    expect(english.data?.[0]).toMatchObject({ name: names.en });
    expect(french.data).toEqual([]);
  });

  it.each([DISABLED, "nl"] as const)(
    "refuses to serve the unavailable language %s",
    async (locale) => {
      const { product } = await bilingual();
      const [list, byId] = await Promise.all([
        anyone.products.get({ query: { locale } }),
        anyone.products({ id: product.id }).get({ query: { locale } }),
      ]);
      for (const { error } of [list, byId]) {
        expect(error).toMatchObject({
          status: 404,
          value: { code: "STORE_LOCALE_NOT_SERVED" },
        });
      }
    },
  );
});

afterAll(() => expectNoDrift(testDb));
