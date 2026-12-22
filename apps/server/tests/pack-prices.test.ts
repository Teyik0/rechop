import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { originOf } from "@rechop/server/lib/hosts/origins";
import type { currency } from "@rechop/server/modules/price-lists/model";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { storeRouter } from "@rechop/server/modules/stores";
import { eq, sql } from "drizzle-orm";

import { priceListTable, storeTable } from "../drizzle/schema";
import { testDb } from "./setup";
import {
  createSessionCookie,
  createShop,
  createTestCategory,
  expectDefined,
  expectNoDrift,
  expectSingle,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  ownStock,
  randomLowerString,
  runBlocked,
  sentSlots,
  shippingAddress,
  shopperAt,
  translated,
} from "./utils/helper";
import { serveDomains, shopPriceListId } from "./utils/stores";

await mockUtapi();
const image = `${import.meta.dir}/public/cumin.webp`;
const query = { query: { locale: LOCALE } };
const cookie = await createSessionCookie(testDb);
const member = { headers: { cookie } };
const { products } = treaty(productsRouter, member);
const { stores } = treaty(storeRouter, member);
const anyone = treaty(storeRouter);

let stripe: Awaited<ReturnType<typeof mockStripe>>;

beforeAll(async () => {
  stripe = await mockStripe();
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
});

type Amounts = Record<string, number>;

const entries = (amounts: Amounts) =>
  Object.entries(amounts).map(([storeId, amount]) => ({ storeId, amount }));

const spice = async (amounts: Amounts) => {
  const category = await createTestCategory({ testDb });
  const { data, error } = await products.post({
    translations: translated(`spice ${randomLowerString(8)}`),
    status: "PUBLISHED",
    categoryId: category.id,
    images: [{ position: 0, file: file(image) }],
    ...ownStock([
      {
        prices: entries(amounts),
        inventory: { quantity: 50 },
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

const duo = (
  amounts: Amounts,
  [salt, pepper]: readonly [string, string],
  surcharges?: Amounts,
  quantity = 1,
): ProductModel.bundlePostBody["variants"][number] => ({
  prices: entries(amounts),
  names: named("duo"),
  slots: [
    {
      quantity,
      options: [
        { variantId: salt },
        {
          variantId: pepper,
          ...(surcharges && { surcharges: entries(surcharges) }),
        },
      ],
    },
  ],
});

const postPack = async (
  variant: ProductModel.bundlePostBody["variants"][number],
) =>
  await products.post({
    kind: "BUNDLE",
    translations: translated(`duo ${randomLowerString(8)}`),
    status: "PUBLISHED",
    images: [{ position: 0, file: file(image) }],
    variants: [variant],
  });

const readPack = async (id: string) => {
  const { data, error } = await products({ id }).get(query);
  expect(error).toBeNull();
  if (data?.kind !== "BUNDLE") {
    throw new Error("Expected a pack");
  }
  const [variant] = data.variants;
  expectDefined(variant);
  const [slot] = variant.slots;
  expectDefined(slot);
  return { version: data.version, variant, slot };
};

const createPack = async (
  variant: ProductModel.bundlePostBody["variants"][number],
) => {
  const { data, error } = await postPack(variant);
  expect(error).toBeNull();
  expectDefined(data);
  return { id: data.id, ...(await readPack(data.id)) };
};

const editPack = async (
  pack: Awaited<ReturnType<typeof createPack>>,
  edit: Omit<
    NonNullable<ProductModel.bundleVariantOperations["update"]>[number],
    "id"
  >,
) =>
  await products({ id: pack.id }).patch(
    { variants: { update: [{ id: pack.variant.id, ...edit }] } },
    { headers: { "x-version": pack.version } },
  );

const surchargesOf = async (id: string) =>
  (await readPack(id)).slot.options.map(({ surcharges }) => surcharges);

const openShop = async (money: currency) => {
  const store = await createShop(cookie, { currency: money });
  const host = `shop-${randomLowerString(10)}.example.com`;
  await serveDomains(testDb, store.id, { add: [host] });
  return { id: store.id, currency: money, host };
};

const invalid = { status: 400, value: { code: "INVALID_BUNDLE" } };

describe.concurrent("Pack prices per store", () => {
  test("sells one pack in euros and in pounds, each with its own surcharge from the page to the order", async () => {
    const [euros, pounds] = await Promise.all([
      openShop("EUR"),
      openShop("GBP"),
    ]);
    const [salt, pepper] = await Promise.all([
      spice({ [euros.id]: 400, [pounds.id]: 350 }),
      spice({ [euros.id]: 800 }),
    ]);
    const pack = await createPack(
      duo(
        { [euros.id]: 1000, [pounds.id]: 900 },
        [salt, pepper],
        { [euros.id]: 200, [pounds.id]: 150 },
        2,
      ),
    );
    expect(pack.variant).toMatchObject({
      fromPrice: { [euros.id]: 1000, [pounds.id]: 900 },
    });
    expect(pack.slot.options).toMatchObject([
      { surcharges: {} },
      { surcharges: { [euros.id]: 200, [pounds.id]: 150 } },
    ]);
    const [plain, extra] = pack.slot.options;
    expectDefined(plain);
    expectDefined(extra);

    const bought = async (
      shop: typeof euros,
      surcharge: number,
      total: number,
    ) => {
      const { data: shown } = await anyone
        .stores({ storeId: shop.id })
        .products({ id: pack.id })
        .get(query);
      expect(shown).toMatchObject({
        variants: [
          {
            currency: shop.currency,
            slots: [{ options: [{ surcharge: 0 }, { surcharge }] }],
          },
        ],
      });
      const headers = {
        cookie: await createSessionCookie(testDb, "customer"),
        [PUBLIC_ORIGIN_HEADER]: originOf(shop.host),
      };
      const items = [
        {
          variantId: pack.variant.id,
          quantity: 2,
          selections: [
            { optionId: plain.id, quantity: 1 },
            { optionId: extra.id, quantity: 1 },
          ],
        },
      ];
      const shopper = await shopperAt(headers, shop.id);
      const { data: cart, error } = await shopper.cart.patch(
        { items: { add: items } },
        query,
      );
      expect(error).toBeNull();
      expect(cart).toMatchObject({
        currency: shop.currency,
        subtotalAmount: total * 2,
        lines: [
          {
            unitPrice: total,
            selections: [{ surcharge: 0 }, { surcharge }],
          },
        ],
      });
      const { data: placed, error: refused } = await shopper.checkout.post(
        {
          shippingAddress,
          expected: { total: cart?.totalAmount ?? 0, currency: shop.currency },
        },
        query,
      );
      expect(refused).toBeNull();
      const [line] = placed?.order.items ?? [];
      expect(placed?.order).toMatchObject({ currency: shop.currency });
      expect(line).toMatchObject({ unitPrice: total, totalPrice: total * 2 });
      return line?.children.map(({ allocatedAmount }) => allocatedAmount);
    };
    expect(await bought(euros, 200, 1200)).toEqual([667, 1733]);
    expect(await bought(pounds, 150, 1050)).toEqual([900, 1200]);
    await expectNoDrift(testDb);
  });

  test("prices a pack in each store's list from its cheapest choice there", async () => {
    const [one, two] = await Promise.all([
      createShop(cookie),
      createShop(cookie),
    ]);
    const spices = await Promise.all([
      spice({ [one.id]: 400 }),
      spice({ [one.id]: 800 }),
    ]);
    const { prices, names, slots } = duo(
      { [one.id]: 1000, [two.id]: 1000 },
      spices,
      { [one.id]: 200, [two.id]: 0 },
      3,
    );
    const [slot] = slots;
    expectDefined(slot);
    const [plain, extra] = slot.options;
    expectDefined(plain);
    expectDefined(extra);
    const pack = await createPack({
      prices,
      names,
      slots: [
        {
          ...slot,
          options: [
            { ...plain, surcharges: entries({ [one.id]: 100, [two.id]: 50 }) },
            extra,
          ],
        },
      ],
    });
    const listed = await Promise.all(
      [one, two].map(async ({ id }) => {
        const { data } = await anyone
          .stores({ storeId: id })
          .products.get({ query: { locale: LOCALE, kind: "BUNDLE" } });
        return data?.map((row) => [row.id, row.priceMin]);
      }),
    );
    expect(listed).toEqual([[[pack.id, 1300]], [[pack.id, 1000]]]);
    await expectNoDrift(testDb);
  });

  test("refuses a surcharge missing in a store that sells the pack, sent where it is not sold, or on a fixed item", async () => {
    const [one, two] = await Promise.all([
      createShop(cookie),
      createShop(cookie, { currency: "GBP" }),
    ]);
    const spices = await Promise.all([
      spice({ [one.id]: 400 }),
      spice({ [one.id]: 800 }),
    ]);
    const both = { [one.id]: 1000, [two.id]: 900 };
    const missing = await postPack(duo(both, spices, { [one.id]: 200 }));
    expect(missing.error).toMatchObject(invalid);
    expect(JSON.stringify(missing.error?.value)).toContain(two.id);
    const unsold = await postPack(
      duo({ [one.id]: 1000 }, spices, { [one.id]: 200, [two.id]: 100 }),
    );
    expect(unsold.error).toMatchObject(invalid);
    const fixed = await postPack({
      ...duo({ [one.id]: 1000 }, spices),
      slots: [
        {
          quantity: 1,
          options: [{ variantId: spices[0], surcharges: entries(both) }],
        },
      ],
    });
    expect(fixed.error).toMatchObject(invalid);
    const included = await createPack(
      duo(both, spices, { [one.id]: 200, [two.id]: 0 }),
    );
    expect(await surchargesOf(included.id)).toEqual([
      {},
      { [one.id]: 200, [two.id]: 0 },
    ]);
  });

  test("asks for the surcharges of a store the pack starts selling in, and drops those of one it leaves", async () => {
    const [one, two] = await Promise.all([
      createShop(cookie),
      createShop(cookie, { currency: "GBP" }),
    ]);
    const spices = await Promise.all([
      spice({ [one.id]: 400 }),
      spice({ [one.id]: 800 }),
    ]);
    const pack = await createPack(
      duo({ [one.id]: 1000 }, spices, { [one.id]: 200 }),
    );
    const opened = { create: entries({ [two.id]: 900 }) };
    const refused = await editPack(pack, { prices: opened });
    expect(refused.error).toMatchObject(invalid);
    const [slot] = sentSlots(pack.variant);
    expectDefined(slot);
    const { error } = await editPack(pack, {
      prices: opened,
      slots: duo({}, spices, { [one.id]: 200, [two.id]: 150 }).slots.map(
        (sent) => ({ ...sent, id: slot.id }),
      ),
    });
    expect(error).toBeNull();
    const after = await readPack(pack.id);
    expect(after.slot.options).toEqual([
      expect.objectContaining({ id: pack.slot.options[0]?.id, surcharges: {} }),
      expect.objectContaining({
        id: pack.slot.options[1]?.id,
        surcharges: { [one.id]: 200, [two.id]: 150 },
      }),
    ]);

    const { error: closed } = await editPack(
      { id: pack.id, ...after },
      { prices: { delete: [one.id] } },
    );
    expect(closed).toBeNull();
    expect(await surchargesOf(pack.id)).toEqual([{}, { [two.id]: 150 }]);
    await expectNoDrift(testDb);
  });

  test("opens a pack in a new store without its surcharges when every choice is included", async () => {
    const [one, two] = await Promise.all([
      createShop(cookie),
      createShop(cookie, { currency: "GBP" }),
    ]);
    const spices = await Promise.all([
      spice({ [one.id]: 400 }),
      spice({ [one.id]: 800 }),
    ]);
    const pack = await createPack(
      duo({ [one.id]: 1000 }, spices, { [one.id]: 0 }),
    );
    expect(await surchargesOf(pack.id)).toEqual([{}, {}]);
    const { error } = await editPack(pack, {
      prices: { create: entries({ [two.id]: 900 }) },
    });
    expect(error).toBeNull();
    expect((await readPack(pack.id)).variant.fromPrice).toEqual({
      [one.id]: 1000,
      [two.id]: 900,
    });
    await expectNoDrift(testDb);
  });

  test("keeps the last price of a published product when only one of the stores that share it is named", async () => {
    const base = await createShop(cookie);
    const spices = await Promise.all([
      spice({ [base.id]: 400 }),
      spice({ [base.id]: 800 }),
    ]);
    await createShop(cookie, { prices: { shareWith: base.id } });
    const pack = await createPack(duo({ [base.id]: 1000 }, spices));
    const prices = { delete: [base.id] };
    const required = { status: 400, value: { code: "PUBLISH_PRICE_REQUIRED" } };
    expect((await editPack(pack, { prices })).error).toMatchObject(required);

    const category = await createTestCategory({ testDb });
    const { data: alone } = await products.post({
      translations: translated(`spice ${randomLowerString(8)}`),
      status: "PUBLISHED",
      categoryId: category.id,
      images: [{ position: 0, file: file(image) }],
      ...ownStock([
        {
          prices: entries({ [base.id]: 400 }),
          inventory: { quantity: 5 },
          attributeValueIds: [],
        },
      ]),
    });
    expectSingle(alone);
    const refused = await products({ id: alone.id }).patch(
      { variants: { update: [{ id: alone.variants[0]?.id ?? "", prices }] } },
      { headers: { "x-version": alone.version } },
    );
    expect(refused.error).toMatchObject(required);
  });

  test("keeps one surcharge for stores that share their prices, and copies it for one that stops", async () => {
    const base = await createShop(cookie);
    const [first, second] = await Promise.all([
      spice({ [base.id]: 400 }),
      spice({ [base.id]: 800 }),
    ]);
    const sister = await createShop(cookie, {
      prices: { shareWith: base.id },
    });
    const pack = await createPack(
      duo({ [base.id]: 1000 }, [first, second], { [sister.id]: 200 }),
    );
    expect(await surchargesOf(pack.id)).toEqual([
      {},
      { [base.id]: 200, [sister.id]: 200 },
    ]);
    const conflicting = await postPack(
      duo({ [base.id]: 1000 }, [first, second], {
        [base.id]: 200,
        [sister.id]: 300,
      }),
    );
    expect(conflicting.error).toMatchObject({
      status: 422,
      value: { code: "SHARED_PRICE_CONFLICT" },
    });

    const own = await stores({ storeId: sister.id }).patch(
      {
        prices: { copyFrom: sister.id },
      },
      { headers: { "x-version": sister.version } },
    );
    expect(own.error).toBeNull();
    expectDefined(own.data);
    const split = await readPack(pack.id);
    const { error } = await editPack(
      { id: pack.id, ...split },
      {
        slots: sentSlots(split.variant).map((slot) => ({
          ...slot,
          options: slot.options.map((option) =>
            option.surcharges?.length
              ? {
                  ...option,
                  surcharges: entries({ [base.id]: 200, [sister.id]: 350 }),
                }
              : option,
          ),
        })),
      },
    );
    expect(error).toBeNull();
    expect(await surchargesOf(pack.id)).toEqual([
      {},
      { [base.id]: 200, [sister.id]: 350 },
    ]);

    const emptied = await stores({ storeId: sister.id }).patch(
      { prices: {} },
      { headers: { "x-version": own.data.version } },
    );
    expect(emptied.error).toBeNull();
    expect(await surchargesOf(pack.id)).toEqual([{}, { [base.id]: 200 }]);
    await expectNoDrift(testDb);
  });

  test("writes nothing when a pack comes back with the same surcharges", async () => {
    const store = await createShop(cookie);
    const spices = await Promise.all([
      spice({ [store.id]: 400 }),
      spice({ [store.id]: 800 }),
    ]);
    const pack = await createPack(
      duo({ [store.id]: 1000 }, spices, { [store.id]: 200 }),
    );
    const { data, error } = await editPack(pack, {
      slots: sentSlots(pack.variant),
    });
    expect(error).toBeNull();
    expect(data).toMatchObject({ version: pack.version });

    const rows = () =>
      testDb.db.execute<{ xmin: string }>(
        sql`select xmin::text from "BundleOptionPrice" where "optionId" = ${pack.slot.options[1]?.id}`,
      );
    const before = await rows();
    const { data: doubled } = await editPack(pack, {
      slots: sentSlots(pack.variant).map((slot) => ({ ...slot, quantity: 2 })),
    });
    expect(doubled).toMatchObject({ version: pack.version + 1 });
    expect(before).toHaveLength(1);
    expect(await rows()).toEqual(before);
  });

  test("refuses surcharges for a store that moves to other prices while they are saved", async () => {
    const [base, other] = await Promise.all([
      createShop(cookie),
      createShop(cookie),
    ]);
    const spices = await Promise.all([
      spice({ [base.id]: 400 }),
      spice({ [base.id]: 800 }),
    ]);
    const sister = await createShop(cookie, { prices: { shareWith: base.id } });
    const pack = await createPack(
      duo({ [base.id]: 1000 }, spices, { [base.id]: 200 }),
    );
    const elsewhere = await shopPriceListId(testDb, other.id);
    const outcome = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: storeTable.id })
          .from(storeTable)
          .where(eq(storeTable.id, sister.id))
          .for("update"),
      () =>
        editPack(pack, {
          slots: sentSlots(pack.variant).map((slot) => ({
            ...slot,
            options: slot.options.map((option) =>
              option.surcharges?.length
                ? {
                    ...option,
                    surcharges: entries({ [base.id]: 300, [sister.id]: 300 }),
                  }
                : option,
            ),
          })),
        }),
      (tx) =>
        tx
          .update(storeTable)
          .set({ priceListId: elsewhere })
          .where(eq(storeTable.id, sister.id)),
    );
    expect(outcome.error).toMatchObject({
      status: 409,
      value: { code: "CATALOG_BUSY" },
    });
    expect(await surchargesOf(pack.id)).toEqual([{}, { [base.id]: 200 }]);
    await expectNoDrift(testDb);
  });

  test("re-checks the stores that share their prices under the write lock", async () => {
    const [store, other] = await Promise.all([
      createShop(cookie),
      createShop(cookie),
    ]);
    const spices = await Promise.all([
      spice({ [other.id]: 400 }),
      spice({ [other.id]: 800 }),
    ]);
    const [own, shared] = await Promise.all(
      [store, other].map(({ id }) => shopPriceListId(testDb, id)),
    );
    expectDefined(own);
    const outcome = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: storeTable.id })
          .from(storeTable)
          .where(eq(storeTable.id, store.id))
          .for("update"),
      () =>
        postPack(
          duo({ [store.id]: 1000, [other.id]: 1000 }, spices, {
            [store.id]: 200,
            [other.id]: 300,
          }),
        ),
      async (tx) => {
        await tx
          .update(storeTable)
          .set({ priceListId: shared })
          .where(eq(storeTable.id, store.id));
        await tx.delete(priceListTable).where(eq(priceListTable.id, own));
      },
    );
    expect(outcome.error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: { problems: [{ code: "SHARED_PRICE_CONFLICT" }] },
      },
    });
  });
});

describe.concurrent("A pack whose prices a new store comes to share", () => {
  const sharedPack = async () => {
    const base = await createShop(cookie);
    const sister = await createShop(cookie, { prices: { shareWith: base.id } });
    const spices = await Promise.all([
      spice({ [base.id]: 400 }),
      spice({ [base.id]: 800 }),
    ]);
    const pack = await createPack(
      duo({ [base.id]: 1000 }, spices, { [base.id]: 250 }),
    );
    return {
      sister,
      pack,
      join: () => createShop(cookie, { prices: { shareWith: base.id } }),
      reprice: () =>
        editPack(pack, {
          prices: { update: [{ storeId: base.id, amount: 1400 }] },
        }),
      expectRepriced: async (joined: string) =>
        expect((await readPack(pack.id)).variant.prices).toEqual({
          [base.id]: 1400,
          [sister.id]: 1400,
          [joined]: 1400,
        }),
    };
  };

  test("reprices the pack while a store is created on its price list", async () => {
    await Promise.all(
      Array.from({ length: 6 }, async () => {
        const { expectRepriced, join, reprice } = await sharedPack();
        const [joined, repriced] = await Promise.all([join(), reprice()]);
        expect(repriced.error).toBeNull();
        await expectRepriced(joined.id);
      }),
    );
  });

  test("reprices the pack once the store created meanwhile is saved", async () => {
    const { expectRepriced, join, reprice, sister } = await sharedPack();
    let joined = "";
    const repriced = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: storeTable.id })
          .from(storeTable)
          .where(eq(storeTable.id, sister.id))
          .for("update"),
      reprice,
      async () => {
        joined = (await join()).id;
      },
    );
    expect(repriced.error).toBeNull();
    await expectRepriced(joined);
  });
});
