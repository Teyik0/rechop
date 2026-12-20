import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { cartRouter } from "@rechop/server/modules/carts";
import { discountRouter } from "@rechop/server/modules/discounts";
import type * as DiscountModel from "@rechop/server/modules/discounts/model";
import { ordersRouter } from "@rechop/server/modules/orders";
import type { currency } from "@rechop/server/modules/price-lists/model";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import { eq } from "drizzle-orm";

import { discountTable, storeTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createMember,
  createSessionCookie,
  createShop,
  createTestCategory,
  expectDefined,
  expectNoDrift,
  expectSingle,
  file,
  FR_SHIPPING,
  inTurn,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  ownStock,
  randomLowerString,
  shippingAddress,
  translated,
} from "../utils/helper";
import { serveDomains } from "../utils/stores";

await mockUtapi();
const image = `${import.meta.dir}/../public/cumin.webp`;
const query = { query: { locale: LOCALE } };
const cookie = await createSessionCookie(testDb);
const { products } = treaty(productsRouter, { headers: { cookie } });
const { stores } = treaty(storeRouter, { headers: { cookie } });
const { discounts } = treaty(discountRouter, { headers: { cookie } });

let stripe: Awaited<ReturnType<typeof mockStripe>>;

beforeAll(async () => {
  stripe = await mockStripe();
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
});

const open = async (sold: currency, shopper?: string) => {
  const { id, handle } = await createShop(cookie, {
    currency: sold,
    prices: {},
  });
  const host = `${handle}.example.com`;
  await serveDomains(testDb, id, { add: [host] });
  const headers = {
    cookie: shopper ?? (await createSessionCookie(testDb, "customer")),
    [PUBLIC_ORIGIN_HEADER]: originOf(host),
  };
  const carts = treaty(cartRouter, { headers });
  return {
    id,
    cart: carts.stores({ storeId: id }).cart,
    pay: carts.account.cart.checkout,
    orders: treaty(ordersRouter, { headers }).orders,
  };
};
type Shop = Awaited<ReturnType<typeof open>>;

const sell = async (shops: Shop[], amount = 1000) => {
  const category = await createTestCategory({ testDb });
  const { data, error } = await products.post({
    translations: translated(`cumin ${randomLowerString(8)}`),
    status: "PUBLISHED",
    categoryId: category.id,
    images: [{ position: 0, file: file(image) }],
    ...ownStock([
      {
        prices: shops.map(({ id }) => ({ storeId: id, amount })),
        inventory: { quantity: 100 },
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

const newCode = () => `S${randomLowerString(12).toUpperCase()}`;

const offer = async (
  rule: Omit<DiscountModel.postBody, "translations" | "codes">,
) => {
  const code = newCode();
  const { data, error } = await discounts.post({
    ...rule,
    translations: named("store discount"),
    ...(rule.automatic ? {} : { codes: { code } }),
  });
  expect(error).toBeNull();
  expectDefined(data);
  return { ...data, code };
};

const ruleOf = (discount: DiscountModel.discountResult) => ({
  kind: discount.kind,
  percent: discount.percent,
  amounts: discount.amounts,
  storeIds: discount.storeIds,
  appliesTo: discount.appliesTo,
  targets: discount.targets.map(
    ({ type, id }) => ({ [`${type}Id`]: id }) as DiscountModel.target,
  ),
  oncePerCustomer: discount.oncePerCustomer,
  active: discount.active,
  startsAt: discount.startsAt,
  endsAt: discount.endsAt,
});

const edit = async (
  discount: DiscountModel.discountResult,
  change: Partial<DiscountModel.patchBody>,
) =>
  await discounts({ id: discount.id }).patch(
    { ...ruleOf(discount), ...change },
    { headers: { "x-version": discount.version } },
  );

const apply = async (
  { cart }: Shop,
  variantId: string,
  quantity: number,
  discountCode?: string,
) =>
  await cart.patch(
    {
      items: { add: [{ variantId, quantity }] },
      ...(discountCode && { discountCode }),
    },
    query,
  );

const checkout = (
  { orders }: Shop,
  variantId: string,
  quantity: number,
  discountCode: string,
) =>
  orders.checkout.post({
    items: [{ variantId, quantity }],
    shippingAddress,
    locale: LOCALE,
    discountCode,
  });

const notInStore = {
  status: 409,
  value: { code: "DISCOUNT_NOT_IN_STORE" },
};

const welcome = {
  kind: "AMOUNT",
  appliesTo: "ORDER",
  amounts: [
    { currency: "EUR", value: 500, minSubtotal: 3000 },
    { currency: "GBP", value: 400, minSubtotal: 2000 },
  ],
} satisfies Omit<DiscountModel.postBody, "translations">;

describe.concurrent("Discounts per store", () => {
  test("one code is worth its own amount and minimum in each currency, with one counter", async () => {
    const [euros, pounds, code] = await Promise.all([
      open("EUR"),
      open("GBP"),
      offer(welcome),
    ]);
    const variantId = await sell([euros, pounds]);
    const [short, inEuros, inPounds] = [
      await apply(euros, variantId, 2, code.code),
      await apply(euros, variantId, 1),
      await apply(pounds, variantId, 2, code.code),
    ];
    expect(short.data).toMatchObject({
      discountAmount: 0,
      discount: { code: code.code, missing: 1000 },
    });
    expect(inEuros.data).toMatchObject({
      currency: "EUR",
      discountAmount: 500,
    });
    expect(inPounds.data).toMatchObject({
      currency: "GBP",
      discountAmount: 400,
    });
    const placed = await Promise.all([
      checkout(euros, variantId, 3, code.code),
      checkout(pounds, variantId, 2, code.code),
    ]);
    expect(placed.map(({ error }) => error)).toEqual([null, null]);
    const { data: after } = await discounts({ id: code.id }).get();
    expect(after).toMatchObject({
      codes: [{ code: code.code, used: 2 }],
      stats: { orders: 2 },
    });
  });

  test("an amount is never offered in a currency it has no value for", async () => {
    const [francs, coded] = await Promise.all([open("CHF"), offer(welcome)]);
    const variantId = await sell([francs]);
    const targeted = {
      appliesTo: "ITEMS",
      automatic: true,
      targets: [{ variantId }],
    } satisfies Partial<DiscountModel.postBody>;
    const [amount, fixed, minimum, percent] = await Promise.all([
      offer({ ...targeted, kind: "AMOUNT", amounts: welcome.amounts }),
      offer({
        ...targeted,
        kind: "FIXED_PRICE",
        minQuantity: 2,
        amounts: [{ currency: "EUR", value: 100, minSubtotal: 0 }],
      }),
      offer({
        ...targeted,
        kind: "PERCENT",
        percent: 50,
        amounts: [{ currency: "EUR", minSubtotal: 3000 }],
      }),
      offer({ ...targeted, kind: "PERCENT", percent: 10 }),
    ]);
    const { data: cart } = await apply(francs, variantId, 5);
    expect(cart).toMatchObject({ currency: "CHF", discountAmount: 500 });
    const shown = cart?.promotions.map(({ discountId }) => discountId);
    expect(shown).toContain(percent.id);
    for (const { id } of [amount, fixed, minimum]) {
      expect(shown).not.toContain(id);
    }
    const [inCart, atCheckout] = [
      await apply(francs, variantId, 1, coded.code),
      await checkout(francs, variantId, 5, coded.code),
    ];
    expect(inCart.error).toMatchObject(notInStore);
    expect(atCheckout.error).toMatchObject(notInStore);

    const { error } = await edit(coded, {
      amounts: [
        ...coded.amounts,
        { currency: "CHF", value: 700, minSubtotal: 0 },
      ],
    });
    expect(error).toBeNull();
    const { data: opened } = await apply(francs, variantId, 1, coded.code);
    expect(opened).toMatchObject({ discountAmount: 700 });
  });

  test("a discount limited to some stores is refused in the others, and a new store gets only the open ones", async () => {
    const [chosen, other] = await Promise.all([open("EUR"), open("EUR")]);
    const [limited, everywhere] = await Promise.all([
      offer({
        kind: "PERCENT",
        percent: 20,
        appliesTo: "ORDER",
        storeIds: [chosen.id],
      }),
      offer({ kind: "PERCENT", percent: 10, appliesTo: "ORDER" }),
    ]);
    expect(limited.storeIds).toEqual([chosen.id]);
    expect(everywhere.storeIds).toBeNull();
    const later = await open("EUR");
    const variantId = await sell([chosen, other, later]);
    const automatic = await offer({
      kind: "PERCENT",
      percent: 5,
      automatic: true,
      appliesTo: "ITEMS",
      targets: [{ variantId }],
      storeIds: [chosen.id],
    });
    const [accepted, refused, late, open10] = [
      await apply(chosen, variantId, 1, limited.code),
      await apply(other, variantId, 1, limited.code),
      await apply(later, variantId, 1, limited.code),
      await apply(later, variantId, 1, everywhere.code),
    ];
    expect(accepted.data).toMatchObject({ discountAmount: 200 });
    expect(
      accepted.data?.promotions.map(({ discountId }) => discountId),
    ).toContain(automatic.id);
    expect(refused.error).toMatchObject(notInStore);
    expect(late.error).toMatchObject(notInStore);
    expect(open10.data).toMatchObject({ discountAmount: 100 });
    expect(
      open10.data?.promotions.map(({ discountId }) => discountId),
    ).not.toContain(automatic.id);
  });

  test("once per customer counts the orders of every store", async () => {
    const shopper = await createSessionCookie(testDb, "customer");
    const [euros, pounds, code] = await Promise.all([
      open("EUR", shopper),
      open("GBP", shopper),
      offer({ ...welcome, oncePerCustomer: true }),
    ]);
    const variantId = await sell([euros, pounds]);
    const first = await checkout(euros, variantId, 3, code.code);
    expect(first.error).toBeNull();
    const again = await checkout(pounds, variantId, 3, code.code);
    expect(again.error).toMatchObject({
      status: 409,
      value: { code: "DISCOUNT_ALREADY_USED" },
    });
  });

  test("a code already in the cart stops there once its discount leaves the store", async () => {
    const [shop, elsewhere, code] = await Promise.all([
      open("EUR"),
      open("EUR"),
      offer(welcome),
    ]);
    const variantId = await sell([shop, elsewhere]);
    const { data: held } = await apply(shop, variantId, 3, code.code);
    expect(held).toMatchObject({ discountAmount: 500 });
    const { data: moved } = await edit(code, { storeIds: [elsewhere.id] });
    expect(moved).toMatchObject({ storeIds: [elsewhere.id], version: 2 });
    const { data: cart } = await shop.cart.get(query);
    expect(cart).toMatchObject({
      discountAmount: 0,
      discount: {
        code: code.code,
        problem: "This discount code is not valid in this store",
      },
      blockedBy: "This discount code is not valid in this store",
    });
    const refused = await shop.pay.post({
      shippingAddress,
      locale: LOCALE,
    });
    expect(refused.error).toMatchObject(notInStore);
    const { data: freed } = await shop.cart.patch(
      { discountCode: null },
      query,
    );
    expect(freed).toMatchObject({ discount: null, blockedBy: null });
  });

  test("an unknown store, or one of another merchant, is refused with every other problem", async () => {
    const other = await createMember(testDb);
    const foreign = await createShop(other.cookie, { prices: {} });
    const missing = Bun.randomUUIDv7();
    const rule = { kind: "PERCENT", percent: 10, appliesTo: "ORDER" } as const;
    const storeIds = [missing, foreign.id];
    const posted = await discounts.post({
      ...rule,
      storeIds,
      translations: named("unknown store"),
      codes: { code: newCode() },
    });
    expect(posted.error).toMatchObject({
      status: 422,
      value: { code: "STORE_NOT_FOUND", field: "storeIds", ids: storeIds },
    });
    const saved = await offer(rule);
    const listed = await edit(saved, {
      storeIds,
      translations: { update: [{ locale: "it", name: "x" }] },
    });
    expect(listed.error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            { code: "TRANSLATION_NOT_FOUND" },
            { code: "TRANSLATION_LOCALE_NOT_FOUND" },
            { field: "storeIds", code: "STORE_NOT_FOUND", ids: storeIds },
          ],
        },
      },
    });
    const { data: kept } = await discounts({ id: saved.id }).get();
    expect(kept).toMatchObject({ version: 1, storeIds: null });
  });

  test("a checkout that waits for an edit of its discount is asked to confirm the new total", async () => {
    const [shop, code] = await Promise.all([open("GBP"), offer(welcome)]);
    const variantId = await sell([shop]);
    const [edited, outcome] = await inTurn(
      testDb,
      discountTable,
      code.id,
      () =>
        edit(code, {
          amounts: [{ currency: "GBP", value: 300, minSubtotal: 0 }],
        }),
      () => checkout(shop, variantId, 3, code.code),
    );
    expect(edited.error).toBeNull();
    expect(outcome.error).toMatchObject({
      status: 409,
      value: { code: "PRICE_CHANGED" },
    });
    const placed = await checkout(shop, variantId, 3, code.code);
    expect(placed.error).toBeNull();
    const { data: after } = await discounts({ id: code.id }).get();
    expect(after).toMatchObject({
      stats: { orders: 1 },
      codes: [{ used: 1 }],
    });
  });

  test("a discount limited to another store during a checkout is refused, not applied", async () => {
    const [shop, elsewhere, code] = await Promise.all([
      open("EUR"),
      open("EUR"),
      offer(welcome),
    ]);
    const variantId = await sell([shop]);
    const [edited, outcome] = await inTurn(
      testDb,
      discountTable,
      code.id,
      () => edit(code, { storeIds: [elsewhere.id] }),
      () => checkout(shop, variantId, 3, code.code),
    );
    expect(edited.error).toBeNull();
    expect(outcome.error).toMatchObject(notInStore);
  });

  test("a checkout that waits for its store to change currency sells nothing at the old amount", async () => {
    const [shop, elsewhere, code] = await Promise.all([
      open("EUR"),
      open("EUR"),
      offer(welcome),
    ]);
    const variantId = await sell([shop, elsewhere]);
    const [changed, outcome] = await inTurn(
      testDb,
      storeTable,
      shop.id,
      () =>
        stores({ storeId: shop.id }).patch({
          currency: "GBP",
          prices: {},
          shipping: { update: FR_SHIPPING },
        }),
      () => checkout(shop, variantId, 3, code.code),
    );
    expect(changed.error).toBeNull();
    expect(outcome.error).toMatchObject({ status: 409 });
    const { data: after } = await discounts({ id: code.id }).get();
    expect(after).toMatchObject({ stats: { orders: 0 }, codes: [{ used: 0 }] });
  });

  test("a store that changes currency keeps no amount of the old one", async () => {
    const [shop, code] = await Promise.all([open("EUR"), offer(welcome)]);
    const { error } = await stores({ storeId: shop.id }).patch({
      currency: "CHF",
      prices: {},
      shipping: { update: FR_SHIPPING },
    });
    expect(error).toBeNull();
    const variantId = await sell([shop]);
    const { data: cart } = await apply(shop, variantId, 3);
    expect(cart).toMatchObject({ currency: "CHF", discountAmount: 0 });
    const coded = await apply(shop, variantId, 1, code.code);
    expect(coded.error).toMatchObject(notInStore);
  });

  test("the database keeps a store a discount names, so the discount never opens to every store", async () => {
    const shop = await open("EUR");
    const limited = await offer({
      kind: "PERCENT",
      percent: 20,
      appliesTo: "ORDER",
      storeIds: [shop.id],
    });
    await expect(
      (async () =>
        await testDb.db.delete(storeTable).where(eq(storeTable.id, shop.id)))(),
    ).rejects.toThrow();
    const { data } = await discounts({ id: limited.id }).get();
    expect(data?.storeIds).toEqual([shop.id]);
  });
});
