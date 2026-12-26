import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import {
  EDGE_COUNTRY_HEADER,
  PUBLIC_ORIGIN_HEADER,
} from "@rechop/server/client";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { discountRouter } from "@rechop/server/modules/discounts";
import { MAX_PRICE } from "@rechop/server/modules/price-lists/constants";
import type { currency } from "@rechop/server/modules/price-lists/model";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import type * as StoreModel from "@rechop/server/modules/stores/model";
import { eq } from "drizzle-orm";

import { shippingRateTable, storeTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import { IRISH_STREET, UNKNOWN_STREET } from "../utils/address-validation";
import {
  createSessionCookie,
  createShop,
  createShopper,
  createTestCategory,
  delivery,
  deliveryTo,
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
  shopperAt,
  translated,
} from "../utils/helper";
import { serveDomains } from "../utils/stores";

await mockUtapi();
const image = `${import.meta.dir}/../public/cumin.webp`;
const query = { locale: LOCALE };
const cookie = await createSessionCookie(testDb);
const { products } = treaty(productsRouter, { headers: { cookie } });
const { stores } = treaty(storeRouter, { headers: { cookie } });
const { discounts } = treaty(discountRouter, { headers: { cookie } });
const anyone = treaty(storeRouter);

let stripe: Awaited<ReturnType<typeof mockStripe>>;

beforeAll(async () => {
  stripe = await mockStripe();
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
});

const EUROPE: StoreModel.homeRate[] = [
  { country: "FR", amount: 490, maxDays: 5 },
  { country: "BE", amount: 790, maxDays: 5 },
  { country: "CH", amount: 1500, maxDays: 5 },
];

const open = async (
  shipping: StoreModel.homeRate[] = EUROPE,
  sold: currency = "EUR",
) => {
  const { id, handle, version } = await createShop(cookie, {
    currency: sold,
    prices: {},
    shipping,
  });
  const host = `${handle}.example.com`;
  await serveDomains(testDb, id, { add: [host] });
  const customer = async (headers: Record<string, string> = {}) => {
    const signedIn = {
      ...headers,
      cookie: await createSessionCookie(testDb, "customer"),
      [PUBLIC_ORIGIN_HEADER]: originOf(host),
    };
    const shopper = await shopperAt(signedIn, id);
    return {
      ...shopper,
      pay: (country: StoreModel.country, expected?: number, maxDays?: number) =>
        shopper.checkout.post(
          {
            delivery: deliveryTo({ country }),
            ...(expected !== undefined && {
              expected: { total: expected, currency: sold, maxDays },
            }),
          },
          { query },
        ),
    };
  };
  return { id, version, host, customer };
};

const sell = async (storeId: string, amount: number) => {
  const category = await createTestCategory({ testDb });
  const name = `cumin ${randomLowerString(8)}`;
  const { data, error } = await products.post({
    translations: translated(name),
    status: "PUBLISHED",
    categoryId: category.id,
    images: [{ position: 0, file: file(image) }],
    ...ownStock([
      {
        prices: [{ storeId, amount }],
        inventory: { quantity: 100 },
        attributeValueIds: [],
      },
    ]),
  });
  expect(error).toBeNull();
  expectSingle(data);
  const [variant] = data.variants;
  expectDefined(variant);
  return { variantId: variant.id, name };
};

const refused = (status: number, code: string) => ({
  error: { status, value: { code } },
});

describe.concurrent("Shipping per store and country", () => {
  test("charges the rate of the country, once, until the cart reaches the free shipping", async () => {
    const shop = await open();
    const [{ variantId }, { cart, pay }] = await Promise.all([
      sell(shop.id, 2500),
      shop.customer(),
    ]);
    const first = await cart.patch(
      { items: { add: [{ variantId, quantity: 1 }] } },
      { query: { ...query, country: "BE" } },
    );
    expect(first.data).toMatchObject({
      shipping: { country: "BE", amount: 790, maxDays: 5 },
      shippingAmount: 790,
      totalAmount: 3290,
      promotions: [
        { name: "Livraison offerte", status: "almost", missingAmount: 2500 },
      ],
      blockedBy: null,
    });
    const placed = await pay("BE", 3290);
    expect(placed.data?.order).toMatchObject({
      shippingAmount: 790,
      totalAmount: 3290,
      delivery: { address: { country: "BE" } },
    });

    const reached = await cart.patch(
      { items: { add: [{ variantId, quantity: 1 }] } },
      { query: { ...query, country: "CH" } },
    );
    expect(reached.data).toMatchObject({
      shipping: { country: "CH", amount: 1500, maxDays: 5 },
      subtotalAmount: 5000,
      shippingAmount: 0,
      totalAmount: 5000,
      promotions: [
        { name: "Livraison offerte", status: "applied", shippingAmount: 1500 },
      ],
    });
    const free = await pay("CH", 5000);
    expect(free.data?.order).toMatchObject({
      shippingAmount: 0,
      totalAmount: 5000,
    });
  });

  test("refuses a country the store does not ship to, and a store that ships nowhere", async () => {
    const [shop, closed] = await Promise.all([open(), open([])]);
    const [{ variantId }, { variantId: kept }, shopper, stuck] =
      await Promise.all([
        sell(shop.id, 1000),
        sell(closed.id, 1000),
        shop.customer(),
        closed.customer(),
      ]);
    await Promise.all([
      shopper.cart.patch(
        { items: { add: [{ variantId, quantity: 1 }] } },
        { query },
      ),
      stuck.cart.patch(
        { items: { add: [{ variantId: kept, quantity: 1 }] } },
        { query },
      ),
    ]);
    const [abroad, nowhere] = await Promise.all([
      shopper.cart.get({ query: { ...query, country: "US" } }),
      stuck.cart.get({ query }),
    ]);
    expect(abroad.data).toMatchObject({ shipping: null, shippingAmount: 0 });
    expect(abroad.data?.blockedBy).toContain("US");
    expect(nowhere.data).toMatchObject({ shipping: null, shippingAmount: 0 });
    expect(nowhere.data?.blockedBy).not.toBeNull();
    expect(await shopper.pay("US")).toMatchObject(
      refused(422, "COUNTRY_NOT_SHIPPED"),
    );
    expect(await stuck.pay("FR")).toMatchObject(
      refused(422, "COUNTRY_NOT_SHIPPED"),
    );
    const { data } = await shopper.orders.get({ query: {} });
    expect(data).toEqual([]);
  });

  test("ships to the customer's last address in the store when none is given, never to one of a sister store", async () => {
    const [shop, sister] = await Promise.all([open(), open()]);
    const shopper = await createShopper(testDb);
    const [here, there, { variantId }, sold] = await Promise.all([
      shopper.shopAt(originOf(shop.host), shop.id),
      shopper.shopAt(originOf(sister.host), sister.id),
      sell(shop.id, 1000),
      sell(sister.id, 1000),
    ]);
    const items = [{ variantId, quantity: 1 }];
    const brussels = deliveryTo({
      city: "Bruxelles",
      country: "BE",
      postalCode: "1000",
    });
    const away = { items: [{ variantId: sold.variantId, quantity: 1 }] };
    expect(
      (await there.order({ ...away, delivery: brussels })).error,
    ).toBeNull();
    expect(await here.order({ items })).toMatchObject(
      refused(422, "SHIPPING_ADDRESS_REQUIRED"),
    );
    const first = await here.order({ items, delivery });
    expect(first.error).toBeNull();
    expect(
      (await there.order({ ...away, delivery: brussels })).error,
    ).toBeNull();
    const again = await here.order({ items });
    expect(again.data?.order).toMatchObject({
      delivery,
      shippingAmount: 490,
    });
  });

  test("prices a cart for the last address, then the country of the visitor, then the cheapest one", async () => {
    const shop = await open([
      { country: "FR", amount: 600, maxDays: 5 },
      { country: "BE", amount: 790, maxDays: 5 },
      { country: "LU", amount: 300, maxDays: 5 },
    ]);
    const [{ variantId }, traveller, unknown] = await Promise.all([
      sell(shop.id, 1000),
      shop.customer({ [EDGE_COUNTRY_HEADER]: "FR" }),
      shop.customer({ [EDGE_COUNTRY_HEADER]: "T1" }),
    ]);
    const add = { items: { add: [{ variantId, quantity: 1 }] } };
    const [near, cheapest] = await Promise.all([
      traveller.cart.patch(add, { query }),
      unknown.cart.patch(add, { query }),
    ]);
    expect(near.data?.shipping?.country).toBe("FR");
    expect(cheapest.data?.shipping?.country).toBe("LU");
    const { error } = await traveller.pay("BE");
    expect(error).toBeNull();
    const back = await traveller.cart.get({ query });
    expect(back.data?.shipping?.country).toBe("BE");
  });

  test("refuses the payment when the rate or a longer delivery changed after the cart was read", async () => {
    const shop = await open();
    const [{ variantId, name }, { cart, pay }] = await Promise.all([
      sell(shop.id, 1000),
      shop.customer(),
    ]);
    await cart.patch(
      { items: { add: [{ variantId, quantity: 1 }] } },
      { query },
    );
    let { version } = shop;
    const raise = async (amount: number, maxDays = 5) => {
      const { data, error } = await stores({ storeId: shop.id }).patch(
        {
          shipping: { update: [{ country: "FR", amount, maxDays }] },
        },
        { headers: { "x-version": version } },
      );
      expect(error).toBeNull();
      expectDefined(data);
      ({ version } = data);
    };
    await raise(590);
    expect(await pay("FR", 1490)).toMatchObject(refused(409, "PRICE_CHANGED"));
    stripe.beforeCreate.set(name, () => raise(690));
    expect(await pay("FR", 1590)).toMatchObject(refused(409, "PRICE_CHANGED"));
    stripe.beforeCreate.delete(name);
    await raise(690, 30);
    expect(await pay("FR", 1690, 5)).toMatchObject(
      refused(409, "PRICE_CHANGED"),
    );
    stripe.beforeCreate.set(name, () => raise(690, 45));
    expect(await pay("FR", 1690, 30)).toMatchObject(
      refused(409, "PRICE_CHANGED"),
    );
    stripe.beforeCreate.delete(name);
    await raise(690, 30);
    expect(await pay("FR", 1690, 30)).toMatchObject({
      status: 201,
      data: { order: { maxDays: 30 } },
    });
  });

  test("a checkout waits for the rate being written, then refuses the old total", async () => {
    const shop = await open();
    const [{ variantId }, { cart, pay }] = await Promise.all([
      sell(shop.id, 1000),
      shop.customer(),
    ]);
    await cart.patch(
      { items: { add: [{ variantId, quantity: 1 }] } },
      { query },
    );
    const outcome = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: storeTable.id })
          .from(storeTable)
          .where(eq(storeTable.id, shop.id))
          .for("no key update"),
      () => pay("FR", 1490),
      (tx) =>
        tx
          .update(shippingRateTable)
          .set({ amount: 990 })
          .where(eq(shippingRateTable.storeId, shop.id)),
    );
    expect(outcome).toMatchObject(refused(409, "PRICE_CHANGED"));
  });

  test("free shipping adds to a code that stacks with nothing", async () => {
    const shop = await open();
    const code = `S${randomLowerString(12).toUpperCase()}`;
    const [{ variantId }, { cart }, created] = await Promise.all([
      sell(shop.id, 6000),
      shop.customer(),
      discounts.post({
        translations: named("ten off"),
        kind: "PERCENT",
        percent: 10,
        appliesTo: "ORDER",
        combinable: false,
        codes: { code },
      }),
    ]);
    expect(created.error).toBeNull();
    const { data } = await cart.patch(
      { items: { add: [{ variantId, quantity: 1 }] }, discountCode: code },
      { query: { ...query, country: "FR" } },
    );
    expect(data).toMatchObject({
      discount: { code, problem: null },
      discountAmount: 600,
      shippingAmount: 0,
      totalAmount: 5400,
    });
  });

  test("a free shipping only counts in its currencies, and a store says from which amount", async () => {
    const [euros, pounds] = await Promise.all([open(), open(EUROPE, "GBP")]);
    const [{ variantId }, { cart }] = await Promise.all([
      sell(pounds.id, 9000),
      pounds.customer(),
    ]);
    const { data } = await cart.patch(
      { items: { add: [{ variantId, quantity: 1 }] } },
      { query: { ...query, country: "FR" } },
    );
    expect(data).toMatchObject({ shippingAmount: 490, promotions: [] });
    const own = await discounts.post({
      translations: named("free from 30"),
      kind: "FREE_SHIPPING",
      amounts: [{ currency: "EUR", minSubtotal: 3000 }],
      appliesTo: "ORDER",
      automatic: true,
      storeIds: [euros.id],
    });
    expect(own.error).toBeNull();
    const [cheaper, none] = await Promise.all([
      anyone.stores.host({ host: euros.host }).get(),
      anyone.stores.host({ host: pounds.host }).get(),
    ]);
    expect(cheaper.data).toMatchObject({
      freeShippingFrom: 3000,
      shipping: EUROPE.toSorted((a, b) => a.country.localeCompare(b.country)),
    });
    expect(none.data?.freeShippingFrom).toBeNull();
  });

  test("a card payment is at least 1.00", async () => {
    const shop = await open([{ country: "FR", amount: 0, maxDays: 5 }]);
    const [{ variantId }, { cart, pay }] = await Promise.all([
      sell(shop.id, 99),
      shop.customer(),
    ]);
    const { data } = await cart.patch(
      { items: { add: [{ variantId, quantity: 1 }] } },
      { query },
    );
    expect(data).toMatchObject({ totalAmount: 99 });
    expect(data?.blockedBy).not.toBeNull();
    expect(await pay("FR")).toMatchObject(
      refused(422, "ORDER_AMOUNT_TOO_SMALL"),
    );
    await cart.patch(
      { items: { add: [{ variantId, quantity: 1 }] } },
      { query },
    );
    expect(await pay("FR")).toMatchObject({ status: 201 });
  });

  test("a cart free of shipping holds items up to the highest amount", async () => {
    const shop = await open([{ country: "FR", amount: 500, maxDays: 5 }]);
    const [{ variantId }, { cart }] = await Promise.all([
      sell(shop.id, MAX_PRICE),
      shop.customer(),
    ]);
    const { data, error } = await cart.patch(
      { items: { add: [{ variantId, quantity: 1 }] } },
      { query },
    );
    expect(error).toBeNull();
    expect(data).toMatchObject({
      shippingAmount: 0,
      totalAmount: MAX_PRICE,
      blockedBy: null,
    });
  });

  test("a country shipped for free promises no free shipping to reach", async () => {
    const shop = await open([
      { country: "FR", amount: 0, maxDays: 5 },
      { country: "BE", amount: 790, maxDays: 5 },
    ]);
    const [{ variantId }, { cart }] = await Promise.all([
      sell(shop.id, 2000),
      shop.customer(),
    ]);
    await cart.patch(
      { items: { add: [{ variantId, quantity: 1 }] } },
      { query },
    );
    const hints = async (country: StoreModel.country) => {
      const { data } = await cart.get({ query: { ...query, country } });
      return data?.promotions.filter(({ kind }) => kind === "FREE_SHIPPING");
    };
    expect(await hints("FR")).toEqual([]);
    expect(await hints("BE")).toEqual([
      expect.objectContaining({ status: "almost" }),
    ]);
  });

  test("an address abroad that Google cannot place ships once confirmed", async () => {
    const shop = await open([{ country: "HK", amount: 2000, maxDays: 5 }]);
    const [{ variantId }, { order }] = await Promise.all([
      sell(shop.id, 1000),
      shop.customer(),
    ]);
    const buy = (addressConfirmed: boolean) =>
      order({
        items: [{ variantId, quantity: 1 }],
        delivery: deliveryTo({
          name: "Wing Chan",
          line1: UNKNOWN_STREET,
          city: "Hong Kong",
          postalCode: "",
          country: "HK",
        }),
        addressConfirmed,
        locale: LOCALE,
      });
    expect(await buy(false)).toMatchObject(refused(409, "ADDRESS_UNCONFIRMED"));
    expect(await buy(true)).toMatchObject({ status: 201 });
  });

  test("a country the store does not ship to is refused before its address is checked", async () => {
    const shop = await open();
    const [{ variantId }, { order }] = await Promise.all([
      sell(shop.id, 1000),
      shop.customer(),
    ]);
    expect(
      await order({
        items: [{ variantId, quantity: 1 }],
        delivery: deliveryTo({
          name: "Wing Chan",
          line1: UNKNOWN_STREET,
          city: "Hong Kong",
          postalCode: "",
          country: "HK",
        }),
        locale: LOCALE,
      }),
    ).toMatchObject(refused(422, "COUNTRY_NOT_SHIPPED"));
  });

  test("a region reaches the order and the postal code of any country is accepted", async () => {
    const shop = await open([{ country: "IE", amount: 900, maxDays: 5 }]);
    const [{ variantId }, { order }] = await Promise.all([
      sell(shop.id, 1000),
      shop.customer(),
    ]);
    const address = {
      name: "Aoife Byrne",
      line1: IRISH_STREET,
      city: "Dublin",
      region: "County Dublin",
      postalCode: "D02 AF30",
      country: "IE" as const,
    };
    const { data, error } = await order({
      items: [{ variantId, quantity: 1 }],
      delivery: deliveryTo(address),
      locale: LOCALE,
    });
    expect(error).toBeNull();
    expect(data?.order.delivery).toMatchObject({ address });
  });
});

describe.concurrent("Shipping rates of a store", () => {
  test("adds, changes and removes countries in one patch", async () => {
    const { id, version } = await open();
    const { data, error } = await stores({ storeId: id }).patch(
      {
        shipping: {
          create: [{ country: "LU", amount: 600, maxDays: 5 }],
          update: [{ country: "BE", amount: 700, maxDays: 5 }],
          delete: ["CH"],
        },
      },
      { headers: { "x-version": version } },
    );
    expect(error).toBeNull();
    const shipping = [
      { country: "BE", amount: 700, maxDays: 5, relayAmount: null },
      { country: "FR", amount: 490, maxDays: 5, relayAmount: null },
      { country: "LU", amount: 600, maxDays: 5, relayAmount: null },
    ] as const;
    expect(data?.shipping).toEqual([...shipping]);
    const { data: listed } = await stores.get();
    expect(listed?.find((store) => store.id === id)?.shipping).toEqual([
      ...shipping,
    ]);
  });

  test("refuses a country twice, one already there and one that is not", async () => {
    const { id, version } = await open();
    const shop = stores({ storeId: id });
    const [taken, unknown, twice] = await Promise.all([
      shop.patch(
        { shipping: { create: [{ country: "FR", amount: 1, maxDays: 5 }] } },
        { headers: { "x-version": version } },
      ),
      shop.patch(
        {
          shipping: {
            update: [{ country: "US", amount: 1, maxDays: 5 }],
            delete: ["IT"],
          },
        },
        { headers: { "x-version": version } },
      ),
      shop.patch(
        {
          shipping: {
            update: [{ country: "FR", amount: 1, maxDays: 5 }],
            delete: ["FR"],
          },
        },
        { headers: { "x-version": version } },
      ),
    ]);
    expect(taken).toMatchObject(refused(409, "SHIPPING_RATE_EXISTS"));
    expect(unknown.error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [{ field: "shipping", code: "SHIPPING_RATE_NOT_FOUND" }],
        },
      },
    });
    expect(twice.status).toBe(422);
    const { data } = await stores.get();
    expect(data?.find((store) => store.id === id)?.shipping).toHaveLength(3);
  });

  test("an empty patch writes nothing", async () => {
    const { id, version } = await open();
    const rows = () =>
      testDb.db
        .select({ country: shippingRateTable.country, at: shippingRateTable })
        .from(shippingRateTable)
        .where(eq(shippingRateTable.storeId, id));
    const before = await rows();
    const { error } = await stores({ storeId: id }).patch(
      {
        shipping: {
          update: [{ country: "FR", amount: 490, maxDays: 5 }],
          create: [],
        },
      },
      { headers: { "x-version": version } },
    );
    expect(error).toBeNull();
    expect(await rows()).toEqual(before);
  });
});
