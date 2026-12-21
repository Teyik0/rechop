import { describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import { eq } from "drizzle-orm";

import { storeTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createSessionCookie,
  createShop,
  createTestCategory,
  expectDefined,
  expectNoDrift,
  expectSingle,
  file,
  LOCALE,
  mockUtapi,
  named,
  ownStock,
  randomLowerString,
  runBlocked,
  translated,
} from "../utils/helper";

await mockUtapi();
const cookie = await createSessionCookie(testDb);
const { products } = treaty(productsRouter, { headers: { cookie } });
const { stores } = treaty(storeRouter, { headers: { cookie } });
const image = `${import.meta.dir}/../public/cumin.webp`;

const spice = async (storeId: string, amount: number) => {
  const category = await createTestCategory({ testDb });
  const { data, error } = await products.post({
    translations: translated(`spice ${randomLowerString(8)}`),
    status: "PUBLISHED",
    categoryId: category.id,
    images: [{ position: 0, file: file(image) }],
    ...ownStock([
      {
        prices: [{ storeId, amount }],
        inventory: { quantity: 20 },
        attributeValueIds: [],
      },
    ]),
  });
  expect(error).toBeNull();
  expectSingle(data);
  const [variant] = data.variants;
  expectDefined(variant);
  return variant.id;
};

const sharedPack = async () => {
  const base = await createShop(cookie);
  const sister = await createShop(cookie, { prices: { shareWith: base.id } });
  const [salt, pepper] = await Promise.all([
    spice(base.id, 400),
    spice(base.id, 800),
  ]);
  const { data, error } = await products.post({
    kind: "BUNDLE",
    translations: translated(`duo ${randomLowerString(8)}`),
    status: "PUBLISHED",
    images: [{ position: 0, file: file(image) }],
    variants: [
      {
        prices: [{ storeId: base.id, amount: 1000 }],
        names: named("duo"),
        slots: [
          {
            quantity: 1,
            options: [
              {
                variantId: salt,
                surcharges: [{ storeId: base.id, amount: 100 }],
              },
              {
                variantId: pepper,
                surcharges: [{ storeId: base.id, amount: 250 }],
              },
            ],
          },
        ],
      },
    ],
  });
  expect(error).toBeNull();
  if (data?.kind !== "BUNDLE") {
    throw new Error("Expected a pack");
  }
  const [variant] = data.variants;
  expectDefined(variant);
  return { base, sister, pack: { ...data, variant } };
};

type Shared = Awaited<ReturnType<typeof sharedPack>>;

const reprice = ({ base, pack }: Shared, amount: number) =>
  products({ id: pack.id }).patch(
    {
      variants: {
        update: [
          {
            id: pack.variant.id,
            prices: { update: [{ storeId: base.id, amount }] },
          },
        ],
      },
    },
    { headers: { "x-version": pack.version } },
  );

const joinBase = ({ base }: Shared) => {
  const handle = `shop-${randomLowerString(10)}`;
  return stores.post({
    name: `Shop ${handle}`,
    handle,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency: "EUR",
    prices: { shareWith: base.id },
  });
};

const priceIn = async ({ pack }: Shared) => {
  const { data, error } = await products({ id: pack.id }).get({
    query: { locale: LOCALE },
  });
  expect(error).toBeNull();
  if (data?.kind !== "BUNDLE") {
    throw new Error("Expected a pack");
  }
  return data.variants[0]?.prices;
};

describe.concurrent("A pack whose prices a new store comes to share", () => {
  it("reprices the pack while a store is created on its price list", async () => {
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        const shared = await sharedPack();
        const [created, repriced] = await Promise.all([
          joinBase(shared),
          reprice(shared, 1400),
        ]);
        expect(created.error).toBeNull();
        expect(repriced.error).toBeNull();
        expectDefined(created.data);
        expect(await priceIn(shared)).toEqual({
          [shared.base.id]: 1400,
          [shared.sister.id]: 1400,
          [created.data.id]: 1400,
        });
      }),
    );
    await expectNoDrift(testDb);
  });

  it("reprices the pack once the store created meanwhile is saved", async () => {
    const shared = await sharedPack();
    let joined: string | undefined;
    const repriced = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: storeTable.id })
          .from(storeTable)
          .where(eq(storeTable.id, shared.sister.id))
          .for("update"),
      () => reprice(shared, 1400),
      async () => {
        const { data, error } = await joinBase(shared);
        expect(error).toBeNull();
        joined = data?.id;
      },
    );
    expect(repriced.error).toBeNull();
    expectDefined(joined);
    expect(await priceIn(shared)).toEqual({
      [shared.base.id]: 1400,
      [shared.sister.id]: 1400,
      [joined]: 1400,
    });
    await expectNoDrift(testDb);
  });
});
