import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { categoryRouter } from "@spice-world/server/modules/categories";
import { storeRouter } from "@spice-world/server/modules/stores";

import { spiceWorldStoreId, testDb } from "../setup";
import {
  createMember,
  expectDefined,
  file,
  LOCALE,
  mockUtapi,
  named,
  randomLowerString,
} from "../utils/helper";

await mockUtapi();
const image = `${import.meta.dir}/../public/cumin.webp`;
const shop = treaty(storeRouter).stores({ storeId: spiceWorldStoreId });
const query = { query: { locale: LOCALE } };
const at = (version: number) => ({ headers: { "x-version": version } });

const merchant = async () => {
  const { cookie } = await createMember(testDb);
  return treaty(categoryRouter, { headers: { cookie } });
};

const post = async (
  { categories }: Awaited<ReturnType<typeof merchant>>,
  name: string,
) => {
  const { data, error } = await categories.post({
    translations: named(name),
    file: file(image),
    attributes: [
      {
        translations: named(`couleur ${randomLowerString(6)}`),
        values: [{ translations: named("rouge") }],
      },
    ],
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

describe.concurrent("Category isolation", () => {
  test("lets two merchants use the same name, and lists and counts each one's own", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const name = `épices ${randomLowerString(8)}`;
    const [own, foreign] = await Promise.all([
      post(mine, name),
      post(theirs, name),
    ]);
    const [list, count] = await Promise.all([
      mine.categories.get({ query: { locale: LOCALE, name } }),
      mine.categories.count.get(),
    ]);
    expect(list.data?.map(({ id }) => id)).toEqual([own.id]);
    expect(count.data).toBe(1);
    expect(foreign.id).not.toBe(own.id);
    expect(own).not.toHaveProperty("organizationId");
  });

  test("answers 404 to another merchant's category on every route", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const foreign = await post(theirs, `poivres ${randomLowerString(8)}`);
    const route = mine.categories({ id: foreign.id });
    const results = await Promise.all([
      route.get(query),
      route.patch({ translations: { update: named("volé") } }, at(1)),
      route.delete(),
    ]);
    expect(results.map(({ status }) => status)).toEqual([404, 404, 404]);
    const { data } = await theirs.categories({ id: foreign.id }).get(query);
    expect(data).toEqual(foreign);
  });

  test("rejects another merchant's attributes and values in a patch", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const [own, foreign] = await Promise.all([
      post(mine, `sels ${randomLowerString(8)}`),
      post(theirs, `sels ${randomLowerString(8)}`),
    ]);
    const [attribute] = foreign.attributes;
    expectDefined(attribute?.values[0]);
    const { error } = await mine.categories({ id: own.id }).patch(
      {
        attributes: {
          update: [
            { id: attribute.id, translations: { update: named("foreign") } },
          ],
        },
        values: {
          create: [
            { attributeId: attribute.id, translations: named("orphan") },
          ],
          delete: [attribute.values[0].id],
        },
      },
      at(own.version),
    );
    expect(error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            {
              field: "attributes",
              code: "CATEGORY_ATTRIBUTE_NOT_FOUND",
              ids: [attribute.id],
            },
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
    const { data } = await theirs.categories({ id: foreign.id }).get(query);
    expect(data).toEqual(foreign);
  });

  test("keeps another merchant's categories out of the Spice World store", async () => {
    const theirs = await merchant();
    const name = `herbes ${randomLowerString(8)}`;
    const foreign = await post(theirs, name);
    const [list, one] = await Promise.all([
      shop.categories.get({ query: { locale: LOCALE, name } }),
      shop.categories({ id: foreign.id }).get(query),
    ]);
    expect(list.data).toEqual([]);
    expect(one.status).toBe(404);
  });
});
