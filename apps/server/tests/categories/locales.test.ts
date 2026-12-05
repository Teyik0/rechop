import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { db } from "@spice-world/server/lib/db";
import { categoryRouter } from "@spice-world/server/modules/categories";

import { localeTable } from "../../drizzle/schema";
import {
  expectDefined,
  file,
  LOCALE,
  randomLowerString,
} from "../utils/helper";
import { api, filePath1 } from "./setup";

const OTHER = "en";
await db
  .insert(localeTable)
  .values({ code: OTHER, searchConfig: "english", enabled: false });

const both = (fr: string, en: string) => ({ [LOCALE]: fr, [OTHER]: en });
const unique = (prefix: string) => `${prefix} ${randomLowerString(8)}`;

describe.concurrent("category translations", () => {
  test("should store every given language and return them all", async () => {
    const name = both(unique("poivre"), unique("pepper"));
    const { data, status } = await api.categories.post({
      name,
      file: file(filePath1),
      attributes: [
        { name: both("couleur", "color"), values: [both("rouge", "red")] },
      ],
    });
    expect(status).toBe(201);
    expectDefined(data);
    expect(data).toMatchObject({
      name,
      image: { altText: name[LOCALE] },
      attributes: [
        {
          name: both("couleur", "color"),
          values: [{ value: both("rouge", "red") }],
        },
      ],
    });
  });

  test.each([
    ["category name", { name: { [OTHER]: "pepper only" } }],
    [
      "attribute value",
      {
        attributes: [
          { name: both("couleur", "color"), values: [{ [OTHER]: "red" }] },
        ],
      },
    ],
  ])("should require the enabled language in a new %s", async (_, body) => {
    const { error } = await api.categories.post({
      name: both(unique("missing"), unique("missing")),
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
      name: both(fr, en),
      file: file(filePath1),
    });
    expect(first.status).toBe(201);
    const crossed = await api.categories.post({
      name: both(en, fr),
      file: file(filePath1),
    });
    expect(crossed.status).toBe(201);
    const taken = await api.categories.post({
      name: both(unique("autre"), en),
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
      name: { [LOCALE]: fr },
      file: file(filePath1),
      attributes: [
        { name: { [LOCALE]: "forme" }, values: [{ [LOCALE]: "moulue" }] },
      ],
    });
    expectDefined(created);
    const [attribute] = created.attributes;
    expectDefined(attribute?.values[0]);
    const route = api.categories({ id: created.id });

    const added = await route.patch({
      name: { [OTHER]: "nutmeg" },
      attributes: {
        update: [
          {
            id: attribute.id,
            name: { [OTHER]: "form" },
            values: {
              update: [
                { id: attribute.values[0].id, value: { [OTHER]: "ground" } },
              ],
            },
          },
        ],
      },
    });
    expect(added.data).toMatchObject({
      name: both(fr, "nutmeg"),
      attributes: [
        {
          name: both("forme", "form"),
          values: [{ value: both("moulue", "ground") }],
        },
      ],
    });

    const removed = await route.patch({
      name: { [OTHER]: null },
      attributes: {
        update: [{ id: attribute.id, name: { [OTHER]: null } }],
      },
    });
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
      name: both(unique("girofle"), unique("clove")),
      file: file(filePath1),
    });
    expectDefined(data);
    const [list, one] = await Promise.all([
      treaty(categoryRouter).categories.get({ query: { locale: OTHER } }),
      treaty(categoryRouter)
        .categories({ id: data.id })
        .get({ query: { locale: OTHER } }),
    ]);
    for (const { error } of [list, one]) {
      expect(error).toMatchObject({
        status: 404,
        value: { code: "LOCALE_NOT_AVAILABLE" },
      });
    }
  });
});
