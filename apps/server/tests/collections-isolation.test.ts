import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { collectionRouter } from "@spice-world/server/modules/collections";

import { testDb } from "./setup";
import {
  createMember,
  createTestProducts,
  expectDefined,
  LOCALE,
  named,
  randomLowerString,
} from "./utils/helper";

const query = { query: { locale: LOCALE } };
const at = (version: number) => ({ headers: { "x-version": version } });

const merchant = async () => {
  const { cookie } = await createMember(testDb);
  return treaty(collectionRouter, { headers: { cookie } });
};

const post = async (
  { collections }: Awaited<ReturnType<typeof merchant>>,
  handle: string,
) => {
  const { data, error } = await collections.post({
    handle,
    translations: named("Épices douces"),
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

describe.concurrent("Collection isolation", () => {
  test("lets two merchants use the same handle, and lists each one's own", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const handle = `douces-${randomLowerString(8)}`;
    const [own, foreign] = await Promise.all([
      post(mine, handle),
      post(theirs, handle),
    ]);
    expect(foreign.id).not.toBe(own.id);
    const { data } = await mine.collections.get(query);
    expect(data?.map(({ id }) => id)).toEqual([own.id]);
    expect(own).not.toHaveProperty("organizationId");
  });

  test("answers 404 to another merchant's collection on every route", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const foreign = await post(theirs, `fortes-${randomLowerString(8)}`);
    const route = mine.collections({ id: foreign.id });
    const results = await Promise.all([
      route.get(query),
      route.patch({ handle: `vole-${randomLowerString(8)}` }, at(1)),
      route.delete(),
    ]);
    expect(results.map(({ status }) => status)).toEqual([404, 404, 404]);
    const { data } = await theirs.collections({ id: foreign.id }).get(query);
    expect(data).toEqual(foreign);
  });

  test("rejects another merchant's products in a post and a patch", async () => {
    const [mine, [product]] = await Promise.all([
      merchant(),
      createTestProducts(testDb, 1),
    ]);
    expectDefined(product);
    const posted = await mine.collections.post({
      handle: `melange-${randomLowerString(8)}`,
      translations: named("Mélange"),
      productIds: [product.id],
    });
    expect(posted.status).toBe(422);
    expect(posted.error?.value).toMatchObject({
      code: "COLLECTION_PRODUCT_NOT_FOUND",
      ids: [product.id],
    });
    const own = await post(mine, `vide-${randomLowerString(8)}`);
    const { error } = await mine
      .collections({ id: own.id })
      .patch({ products: { add: [product.id] } }, at(own.version));
    expect(error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            {
              field: "products",
              code: "COLLECTION_PRODUCT_NOT_FOUND",
              ids: [product.id],
            },
          ],
        },
      },
    });
  });
});
