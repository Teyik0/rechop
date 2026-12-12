import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { inventoryRouter } from "@rechop/server/modules/inventories";
import { priceListRouter } from "@rechop/server/modules/price-lists";
import { productsRouter } from "@rechop/server/modules/products";

import { testDb } from "./setup";
import {
  createMember,
  expectDefined,
  file,
  mockUtapi,
  named,
  randomLowerString,
  translated,
} from "./utils/helper";

await mockUtapi();
const image = `${import.meta.dir}/public/cumin.webp`;

const merchant = async () => {
  const { cookie } = await createMember(testDb);
  const { data: list, error } = await treaty(priceListRouter, {
    headers: { cookie },
  })["price-lists"].post({ name: "Prix EUR", currency: "EUR" });
  expect(error).toBeNull();
  expectDefined(list);
  return {
    priceListId: list.id,
    inventories: treaty(inventoryRouter, { headers: { cookie } }).inventories,
    products: treaty(productsRouter, { headers: { cookie } }).products,
  };
};
type Merchant = Awaited<ReturnType<typeof merchant>>;

const stock = async ({ inventories }: Merchant, name: string) => {
  const { data, error } = await inventories.post({
    name,
    dimension: "COUNT",
    quantity: 10,
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const pack = async (owner: Merchant) => {
  const boxes = await stock(owner, `boîte ${randomLowerString(8)}`);
  const { data, error } = await owner.products.post({
    kind: "BUNDLE",
    translations: translated(`coffret ${randomLowerString(8)}`),
    status: "PUBLISHED",
    images: [{ position: 0, file: file(image) }],
    variants: [
      {
        prices: [{ priceListId: owner.priceListId, amount: 2000 }],
        names: named("coffret"),
        slots: [{ quantity: 1, options: [{ inventoryId: boxes.id }] }],
      },
    ],
  });
  expect(error).toBeNull();
  const variantId = data?.variants[0]?.id;
  expectDefined(variantId);
  return variantId;
};

describe.concurrent("Inventory isolation", () => {
  test("lets two merchants use the same name, and lists and counts each one's own", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const name = `sachet ${randomLowerString(8)}`;
    const [own, foreign] = await Promise.all([
      stock(mine, name),
      stock(theirs, name),
    ]);
    expect(foreign.id).not.toBe(own.id);
    const [list, facets] = await Promise.all([
      mine.inventories.get({ query: { name } }),
      mine.inventories.facets.get({ query: { name } }),
    ]);
    expect(list.data?.map(({ id }) => id)).toEqual([own.id]);
    expect(facets.data?.state.all).toBe(1);
    expect(own).not.toHaveProperty("organizationId");
  });

  test("answers 404 to another merchant's stock on every route", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const foreign = await stock(theirs, `sachet ${randomLowerString(8)}`);
    const route = mine.inventories({ id: foreign.id });
    const results = await Promise.all([
      route.get(),
      route.products.get({ query: {} }),
      route.patch({ adjust: -5 }),
      route.delete(),
    ]);
    expect(results.map(({ status }) => status)).toEqual([404, 404, 404, 404]);
    const { data } = await theirs.inventories({ id: foreign.id }).get();
    expect(data).toEqual(foreign);
  });

  test("answers 404 to assembling or taking apart another merchant's pack", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const variantId = await pack(theirs);
    const [recipe, assembled, taken] = await Promise.all([
      mine.inventories.assembly({ variantId }).get(),
      mine.inventories.assembly({ variantId }).post({ quantity: 1 }),
      mine.inventories.disassembly({ variantId }).post({ quantity: 1 }),
    ]);
    for (const { error } of [recipe, assembled, taken]) {
      expect(error).toMatchObject({
        status: 404,
        value: { code: "PACK_VARIANT_NOT_FOUND" },
      });
    }
    const own = await theirs.inventories.assembly({ variantId }).get();
    expect(own.data).toMatchObject({ variantId, readyStockId: null });
  });
});
