import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { db } from "@spice-world/server/lib/db";
import {
  MAX_ATTRIBUTE_VALUES,
  MAX_ATTRIBUTES,
} from "@spice-world/server/modules/shared";
import { storeRouter } from "@spice-world/server/modules/stores";

import { localeTable } from "../../drizzle/schema";
import type * as CategoryModel from "../../src/modules/categories/model";
import { spiceWorldStoreId } from "../setup";
import {
  expectDefined,
  file,
  LOCALE,
  named,
  randomLowerString,
} from "../utils/helper";
import { api, filePath1 } from "./setup";

const OTHER = "en" as const;
const DRAFTS = ["de", "es", "it"] as const;
await db.insert(localeTable).values(
  [OTHER, ...DRAFTS].map((code) => ({
    code,
    searchConfig: "simple",
    enabled: false,
  })),
);

const both = (fr: string, en: string) => ({ [LOCALE]: fr, [OTHER]: en });
const listed = (fr: string, en: string) => [
  { locale: LOCALE, name: fr },
  { locale: OTHER, name: en },
];
const english = (name: string) => [{ locale: OTHER, name }];
const unique = (prefix: string) => `${prefix} ${randomLowerString(8)}`;
const at = (version: number) => ({ headers: { "x-version": version } });

const bilingual = async () => {
  const fr = unique("safran");
  const { data } = await api.categories.post({
    translations: listed(fr, unique("saffron")),
    file: file(filePath1),
    attributes: [
      {
        translations: named("forme"),
        values: [{ translations: listed("moulue", "ground") }],
      },
    ],
  });
  expectDefined(data);
  const [attribute] = data.attributes;
  expectDefined(attribute?.values[0]);
  return { category: data, attribute, value: attribute.values[0], fr };
};

describe.concurrent("category translations", () => {
  test("should store every given language and return them all", async () => {
    const fr = unique("poivre");
    const en = unique("pepper");
    const { data, status } = await api.categories.post({
      translations: listed(fr, en),
      file: file(filePath1),
      attributes: [
        {
          translations: listed("couleur", "color"),
          values: [{ translations: listed("rouge", "red") }],
        },
      ],
    });
    expect(status).toBe(201);
    expectDefined(data);
    expect(data).toMatchObject({
      name: both(fr, en),
      attributes: [
        {
          name: both("couleur", "color"),
          values: [{ value: both("rouge", "red") }],
        },
      ],
    });
  });

  test("should store the largest attribute set in four languages", async () => {
    const codes = [LOCALE, OTHER, ...DRAFTS];
    const everywhere = (text: string) =>
      Object.fromEntries(codes.map((code) => [code, text]));
    const inAll = (name: string) => codes.map((locale) => ({ locale, name }));
    const letters = (index: number) =>
      String.fromCodePoint(97 + Math.floor(index / 26), 97 + (index % 26));
    const { data, status } = await api.categories.post({
      translations: inAll(unique("vaste")),
      file: file(filePath1),
      attributes: Array.from({ length: MAX_ATTRIBUTES }, (_, index) => ({
        translations: inAll(`attribut ${letters(index)}`),
        values: Array.from({ length: MAX_ATTRIBUTE_VALUES }, (__, nth) => ({
          translations: inAll(`valeur ${nth}`),
        })),
      })),
    });
    expect(status).toBe(201);
    expect(data?.attributes).toHaveLength(MAX_ATTRIBUTES);
    expect(data?.attributes.at(-1)?.values).toHaveLength(MAX_ATTRIBUTE_VALUES);
    expect(data?.attributes.at(-1)?.values.at(-1)?.value).toEqual(
      everywhere(`valeur ${MAX_ATTRIBUTE_VALUES - 1}`),
    );
  });

  test.each([
    ["category name", { translations: english("pepper only") }],
    [
      "attribute value",
      {
        attributes: [
          {
            translations: listed("couleur", "color"),
            values: [{ translations: english("red") }],
          },
        ],
      },
    ],
  ])("should require the enabled language in a new %s", async (_, body) => {
    const { error } = await api.categories.post({
      translations: listed(unique("missing"), unique("missing")),
      file: file(filePath1),
      ...body,
    });
    expect(error).toMatchObject({
      status: 422,
      value: { code: "TRANSLATION_MISSING" },
    });
  });

  test("should keep names unique per language only", async () => {
    const fr = unique("cannelle");
    const en = unique("cinnamon");
    const first = await api.categories.post({
      translations: listed(fr, en),
      file: file(filePath1),
    });
    expect(first.status).toBe(201);
    const crossed = await api.categories.post({
      translations: listed(en, fr),
      file: file(filePath1),
    });
    expect(crossed.status).toBe(201);
    const taken = await api.categories.post({
      translations: listed(unique("autre"), en),
      file: file(filePath1),
    });
    expect(taken.error).toMatchObject({
      status: 409,
      value: { code: "CATEGORY_NAME_ALREADY_EXISTS" },
    });
  });

  test("should add, replace and remove a disabled language", async () => {
    const fr = unique("muscade");
    const { data: created } = await api.categories.post({
      translations: named(fr),
      file: file(filePath1),
      attributes: [
        {
          translations: named("forme"),
          values: [{ translations: named("moulue") }],
        },
      ],
    });
    expectDefined(created);
    const [attribute] = created.attributes;
    expectDefined(attribute?.values[0]);
    const route = api.categories({ id: created.id });

    const added = await route.patch(
      {
        translations: { create: english("nutmeg") },
        attributes: {
          update: [
            { id: attribute.id, translations: { create: english("form") } },
          ],
        },
        values: {
          update: [
            {
              id: attribute.values[0].id,
              translations: { create: english("ground") },
            },
          ],
        },
      },
      at(created.version),
    );
    expectDefined(added.data);
    expect(added.data).toMatchObject({
      name: both(fr, "nutmeg"),
      attributes: [
        {
          name: both("forme", "form"),
          values: [{ value: both("moulue", "ground") }],
        },
      ],
    });

    const removed = await route.patch(
      {
        translations: { delete: [OTHER] },
        attributes: {
          update: [{ id: attribute.id, translations: { delete: [OTHER] } }],
        },
      },
      at(added.data.version),
    );
    expect(removed.data).toMatchObject({
      name: { [LOCALE]: fr },
      attributes: [
        {
          name: { [LOCALE]: "forme" },
          values: [{ value: both("moulue", "ground") }],
        },
      ],
    });
    expect(removed.data?.name).not.toHaveProperty(OTHER);
  });

  test("should not serve a disabled language", async () => {
    const { data } = await api.categories.post({
      translations: listed(unique("girofle"), unique("clove")),
      file: file(filePath1),
    });
    expectDefined(data);
    const shop = treaty(storeRouter).stores({ storeId: spiceWorldStoreId });
    const [list, one] = await Promise.all([
      api.categories.get({ query: { locale: OTHER } }),
      shop.categories({ id: data.id }).get({ query: { locale: OTHER } }),
    ]);
    expect(list.error).toMatchObject({
      status: 404,
      value: { code: "LOCALE_NOT_AVAILABLE" },
    });
    expect(one.error).toMatchObject({
      status: 404,
      value: { code: "STORE_LOCALE_NOT_SERVED" },
    });
  });

  test("should replace a language with update and keep the others", async () => {
    const { category, fr } = await bilingual();
    const { data } = await api
      .categories({ id: category.id })
      .patch(
        { translations: { update: english("saffron renamed") } },
        at(category.version),
      );
    expect(data?.name).toEqual(both(fr, "saffron renamed"));
  });

  test("should refuse to create a language the category already has", async () => {
    const { category } = await bilingual();
    const { error } = await api
      .categories({ id: category.id })
      .patch(
        { translations: { create: named(unique("encore")) } },
        at(category.version),
      );
    expect(error).toMatchObject({
      status: 409,
      value: {
        code: "TRANSLATION_ALREADY_EXISTS",
        detail:
          'This category already has a "fr" translation. Send it under update to change it.',
      },
    });
  });

  test.each([
    ["update", { update: [{ locale: "de", name: "safran" }] }],
    ["delete", { delete: ["de"] }],
  ] satisfies [string, CategoryModel.patchBody["translations"]][])(
    "should refuse to %s a language the category does not have",
    async (_, translations) => {
      const { category } = await bilingual();
      const { error } = await api
        .categories({ id: category.id })
        .patch({ translations }, at(category.version));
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
                  'This category has no "de" translation to update or delete. Send it under create to add it.',
              },
            ],
          },
        },
      });
    },
  );

  test("should refuse one language in two operations", async () => {
    const { category } = await bilingual();
    const { error } = await api
      .categories({ id: category.id })
      .patch(
        { translations: { update: english("saffron"), delete: [OTHER] } },
        at(category.version),
      );
    expect(error).toMatchObject({
      status: 422,
      value: {
        property: "/translations",
        detail: `A language comes once across create, update and delete: "${OTHER}" is sent more than once.`,
      },
    });
  });

  test("should delete a disabled language of a category name", async () => {
    const { category, fr } = await bilingual();
    const { data, status } = await api
      .categories({ id: category.id })
      .patch({ translations: { delete: [OTHER] } }, at(category.version));
    expect(status).toBe(200);
    expect(data?.name).toEqual({ [LOCALE]: fr });
  });

  test("should refuse to update a value in a language it lacks", async () => {
    const { category, value } = await bilingual();
    const { error } = await api.categories({ id: category.id }).patch(
      {
        values: {
          update: [
            {
              id: value.id,
              translations: { update: [{ locale: "de", name: "gemahlen" }] },
            },
          ],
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
              field: "values.update[0].translations",
              code: "TRANSLATION_NOT_FOUND",
              ids: [value.id],
              locales: ["de"],
              detail: expect.stringContaining(
                `Attribute value ${value.id} has no "de" translation`,
              ),
            },
          ],
        },
      },
    });
  });

  test("should refuse to create an attribute name it already has", async () => {
    const { category, attribute } = await bilingual();
    const { error } = await api.categories({ id: category.id }).patch(
      {
        attributes: {
          update: [
            { id: attribute.id, translations: { create: named("aspect") } },
          ],
        },
      },
      at(category.version),
    );
    expect(error).toMatchObject({
      status: 409,
      value: {
        code: "TRANSLATION_ALREADY_EXISTS",
        detail: expect.stringContaining(
          `Attribute ${attribute.id} already has a "fr" translation`,
        ),
      },
    });
  });

  test("should create a value in two languages inside a category edit", async () => {
    const { category, attribute } = await bilingual();
    const { data, status } = await api.categories({ id: category.id }).patch(
      {
        values: {
          create: [
            {
              attributeId: attribute.id,
              translations: listed("entiere", "whole"),
            },
          ],
        },
      },
      at(category.version),
    );
    expect(status).toBe(200);
    expect(data?.attributes[0]?.values.map(({ value }) => value)).toEqual([
      both("moulue", "ground"),
      both("entiere", "whole"),
    ]);
  });
});
