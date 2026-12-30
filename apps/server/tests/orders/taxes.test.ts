import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { discountRouter } from "@rechop/server/modules/discounts";
import { legalRouter } from "@rechop/server/modules/legal";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { eq } from "drizzle-orm";

import { orderTable } from "../../drizzle/schema";
import { priced, testDb } from "../setup";
import { sentEmails } from "../utils/auth-services";
import {
  business,
  createSessionCookie,
  createTestCategory,
  createTestStock,
  delivery,
  deliveryTo,
  expectDefined,
  expectNoDrift,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  payOrder,
  randomLowerString,
  translated,
  waitFor,
} from "../utils/helper";
import {
  edit,
  newLocation,
  openPickup,
  openShop,
  orders,
  parcelAt,
  pickupAt,
  products,
  send,
  stores,
} from "../utils/parcels";
import { createShopper } from "../utils/shoppers";

await mockUtapi();
const headers = { cookie: await createSessionCookie(testDb) };
const { seller } = treaty(legalRouter, { headers });
const { discounts } = treaty(discountRouter, { headers });
const cumin = `${import.meta.dir}/../public/cumin.webp`;
const query = { locale: LOCALE };
const category = await createTestCategory({ testDb });

const charging = {
  ...business,
  vatExempt: false,
  vatNumber: `FR44${business.siren}`,
};

let stripe: Awaited<ReturnType<typeof mockStripe>>;

beforeAll(async () => {
  stripe = await mockStripe();
  const { data } = await seller.get();
  const { error } = await seller.put(charging, {
    headers: { "x-version": data?.version ?? 0 },
  });
  expect(error).toBeNull();
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
});

const sell = async (taxRate: ProductModel.taxRate, amount: number) => {
  const { data, error } = await products.post({
    translations: translated(`article ${randomLowerString(8)}`),
    status: "PUBLISHED",
    categoryId: category.id,
    taxRate,
    images: [{ position: 0, file: file(cumin) }],
    variants: [{ attributeValueIds: [], prices: priced(amount), stock: null }],
  });
  expect(error).toBeNull();
  const variant = data?.variants[0];
  expectDefined(data);
  expectDefined(variant);
  const name = data.translations[LOCALE]?.name;
  expectDefined(name);
  return { id: variant.id, name, productId: data.id, version: data.version };
};

const packOf = async (
  taxRate: ProductModel.taxRate | null,
  amount: number,
  slots: ProductModel.bundleVariantCreate["slots"],
) => {
  const { data, error } = await products.post({
    kind: "BUNDLE",
    translations: translated(`menu ${randomLowerString(8)}`),
    status: "PUBLISHED",
    taxRate,
    images: [{ position: 0, file: file(cumin) }],
    variants: [{ prices: priced(amount), names: named("menu"), slots }],
  });
  expect(error).toBeNull();
  const variant = data?.variants[0];
  expectDefined(variant);
  return variant;
};

const buy = async (
  items: { quantity: number; variantId: string }[],
  to: OrderModel.deliveryChoice = delivery,
  discountCode?: string,
) => {
  const shopper = await createShopper(testDb);
  const { data, error } = await shopper.order({
    items,
    delivery: to,
    discountCode,
  });
  expect(error).toBeNull();
  expectDefined(data);
  const { data: cart } = await shopper.cart.quote.post(
    { items, ...(discountCode && { discountCode }) },
    {
      query: {
        ...query,
        ...(to.method === "HOME"
          ? { country: to.address.country }
          : { delivery: "PICKUP" as const, locationId: to.locationId }),
      },
    },
  );
  expectDefined(cart);
  return { cart, order: data.order, shopper };
};

const codeOf = async (kind: "PERCENT" | "FREE_SHIPPING", percent?: number) => {
  const code = `TVA${randomLowerString(8).toUpperCase()}`;
  const { error } = await discounts.post({
    translations: named(`remise ${code}`),
    codes: { code },
    kind,
    appliesTo: "ORDER",
    ...(percent && { percent }),
  });
  expect(error).toBeNull();
  return code;
};

const soldIn = async (
  countries: { country: "DE" | "GB" | "US" | "ES" | "BE" }[],
) => {
  const shop = await openShop();
  const { data } = await stores({ storeId: shop.store.id }).get();
  expectDefined(data);
  const { error } = await stores({ storeId: shop.store.id }).patch(
    {
      shipping: {
        create: countries.map(({ country }) => ({
          country,
          amount: 500,
          maxDays: 9,
        })),
      },
    },
    { headers: { "x-version": data.version } },
  );
  expect(error).toBeNull();
  return shop;
};

describe.concurrent("VAT of an order", () => {
  test("is taken out of the price and of the shipping, and frozen on the order as the cart showed it", async () => {
    const mill = await sell(2000, 1000);
    const { cart, order } = await buy([{ variantId: mill.id, quantity: 1 }]);
    const taxes = [{ taxRate: 2000, netAmount: 1250, taxAmount: 250 }];
    expect(order).toMatchObject({
      taxScheme: "DOMESTIC",
      taxAmount: 250,
      taxes,
      totalAmount: 1500,
      items: [{ taxRate: 2000 }],
    });
    expect(cart).toMatchObject({
      taxScheme: "DOMESTIC",
      taxes,
      totalAmount: 1500,
    });
  });

  test("splits the shipping and the discount over the rates", async () => {
    const [pepper, mill, code] = await Promise.all([
      sell(550, 900),
      sell(2000, 2400),
      codeOf("PERCENT", 10),
    ]);
    const { cart, order } = await buy(
      [
        { variantId: pepper.id, quantity: 2 },
        { variantId: mill.id, quantity: 1 },
      ],
      delivery,
      code,
    );
    expect(order).toMatchObject({
      discountAmount: 420,
      totalAmount: 4280,
      taxAmount: 501,
      taxes: [
        { taxRate: 550, netAmount: 1754, taxAmount: 96 },
        { taxRate: 2000, netAmount: 2025, taxAmount: 405 },
      ],
    });
    expect(cart.taxes).toEqual(order.taxes);
  });

  test("a menu split by rate counts the wine at 20 % and the dish at 10 %, a single rate counts the whole menu", async () => {
    const shop = await openPickup();
    const [dish, wine, bag] = await Promise.all([
      sell(1000, 1200),
      sell(2000, 600),
      createTestStock(testDb, { onHand: 100 }),
    ]);
    const slots = [
      { quantity: 1, options: [{ variantId: dish.id }] },
      { quantity: 1, options: [{ variantId: wine.id }] },
    ];
    const [split, whole, wrapped] = await Promise.all([
      packOf(null, 1500, slots),
      packOf(2000, 1500, slots),
      packOf(null, 1500, [
        ...slots,
        {
          quantity: 1,
          options: [{ inventoryId: bag.id }],
        },
      ]),
    ]);
    const collected = await shop.collect([
      { variantId: split.id, quantity: 1 },
    ]);
    expect(collected).toMatchObject({
      taxScheme: "DOMESTIC",
      totalAmount: 1500,
      taxAmount: 174,
      taxes: [
        { taxRate: 1000, netAmount: 909, taxAmount: 91 },
        { taxRate: 2000, netAmount: 417, taxAmount: 83 },
      ],
      items: [
        {
          taxRate: null,
          children: [
            { allocatedAmount: 1000, taxRate: 1000 },
            { allocatedAmount: 500, taxRate: 2000 },
          ],
        },
      ],
    });
    const { order: one } = await buy([{ variantId: whole.id, quantity: 1 }]);
    expect(one).toMatchObject({
      taxes: [{ taxRate: 2000, netAmount: 1667, taxAmount: 333 }],
      items: [
        { taxRate: 2000, children: [{ taxRate: null }, { taxRate: null }] },
      ],
    });
    const { order: bagged } = await buy([
      { variantId: wrapped.id, quantity: 1 },
    ]);
    expect(bagged.items[0]?.children.map(({ taxRate }) => taxRate)).toEqual([
      1000, 2000, 2000,
    ]);
  });

  test("what the customer picks decides, its surcharge included", async () => {
    const [dish, juice, wine] = await Promise.all([
      sell(1000, 1200),
      sell(550, 300),
      sell(2000, 600),
    ]);
    const menu = await packOf(null, 1500, [
      { quantity: 1, options: [{ variantId: dish.id }] },
      {
        quantity: 1,
        options: [
          { variantId: juice.id },
          { variantId: wine.id, surcharges: priced(300) },
        ],
      },
    ]);
    const options = "slots" in menu ? (menu.slots[1]?.options ?? []) : [];
    const picking = (index: number) => [
      {
        variantId: menu.id,
        quantity: 1,
        selections: [{ optionId: options[index]?.id ?? "", quantity: 1 }],
      },
    ];
    const shop = await openPickup();
    expect(await shop.collect(picking(0))).toMatchObject({
      totalAmount: 1500,
      taxes: [
        { taxRate: 550, netAmount: 284, taxAmount: 16 },
        { taxRate: 1000, netAmount: 1091, taxAmount: 109 },
      ],
    });
    expect(await shop.collect(picking(1))).toMatchObject({
      totalAmount: 1800,
      taxes: [
        { taxRate: 1000, netAmount: 909, taxAmount: 91 },
        { taxRate: 2000, netAmount: 667, taxAmount: 133 },
      ],
    });
  });

  test("free shipping bears none", async () => {
    const [dish, code] = await Promise.all([
      sell(1000, 1100),
      codeOf("FREE_SHIPPING"),
    ]);
    const { cart, order } = await buy(
      [{ variantId: dish.id, quantity: 1 }],
      delivery,
      code,
    );
    expect(order).toMatchObject({
      totalAmount: 1100,
      taxes: [{ taxRate: 1000, netAmount: 1000, taxAmount: 100 }],
    });
    expect(cart.taxes).toEqual(order.taxes);
  });

  test("always adds up to the total, whatever the amounts", async () => {
    const amounts = Array.from({ length: 12 }, (_, index) => 101 + index * 137);
    const rates = [210, 550, 1000, 2000] as const;
    const sold = await Promise.all(
      amounts.map((amount, index) =>
        sell(rates[index % rates.length] ?? 2000, amount),
      ),
    );
    const code = await codeOf("PERCENT", 7);
    const placed = await Promise.all(
      [2, 3, 5, 7, 11].map((step) =>
        buy(
          sold
            .filter((_, index) => index % step < 2)
            .map(({ id }, index) => ({
              variantId: id,
              quantity: 1 + ((index * step) % 4),
            })),
          delivery,
          step % 2 ? code : undefined,
        ),
      ),
    );
    for (const { cart, order } of placed) {
      expect(cart.taxes).toEqual(order.taxes);
      expect(
        order.taxes.reduce(
          (sum, { netAmount, taxAmount }) => sum + netAmount + taxAmount,
          0,
        ),
      ).toBe(order.totalAmount);
      expect(
        order.taxes.reduce((sum, { taxAmount }) => sum + taxAmount, 0),
      ).toBe(order.taxAmount);
    }
  });

  test("an order given for free has none", async () => {
    const [dish, code] = await Promise.all([
      sell(1000, 800),
      codeOf("PERCENT", 100),
    ]);
    const shop = await openPickup();
    const items = [{ variantId: dish.id, quantity: 1 }];
    const { data, error } = await shop.customer.order({
      items,
      delivery: await pickupAt(shop.customer, shop.near, items),
      discountCode: code,
    });
    expect(error).toBeNull();
    expect(data?.order).toMatchObject({
      totalAmount: 0,
      taxAmount: 0,
      taxes: [],
      taxScheme: "DOMESTIC",
    });
  });

  test("follows where the order goes: French VAT in the EU, none outside its VAT area, the same total everywhere", async () => {
    const shop = await soldIn([
      { country: "DE" },
      { country: "GB" },
      { country: "US" },
      { country: "ES" },
    ]);
    const mill = await sell(2000, 1000);
    const schemes: [Partial<OrderModel.shippingAddress>, string][] = [
      [{ country: "DE", postalCode: "10115" }, "DOMESTIC"],
      [{ country: "DE", postalCode: "78266" }, "EXPORT"],
      [{ country: "ES", postalCode: "28001" }, "DOMESTIC"],
      [{ country: "ES", postalCode: "35 001" }, "EXPORT"],
      [{ country: "GB", postalCode: "BT1 5GS" }, "DOMESTIC"],
      [{ country: "GB", postalCode: "SW1A 1AA" }, "EXPORT"],
      [{ country: "US", postalCode: "10001" }, "EXPORT"],
      [{ country: "FR", postalCode: "20000" }, "DOMESTIC"],
      [{ country: "FR", postalCode: "97400" }, "EXPORT"],
      [{ country: "FR", postalCode: "98000" }, "DOMESTIC"],
      [{ country: "FR", postalCode: "98800" }, "EXPORT"],
    ];
    for (const [address, taxScheme] of schemes) {
      // biome-ignore lint/performance/noAwaitInLoops: one customer has one unpaid order at a time
      const { data, error } = await shop.customer.order({
        items: [{ variantId: mill.id, quantity: 1 }],
        delivery: deliveryTo(address),
      });
      expect(error).toBeNull();
      expect({ address, ...data?.order }).toMatchObject({
        address,
        taxScheme,
        taxAmount: taxScheme === "DOMESTIC" ? 250 : 0,
        totalAmount: 1500,
        items: [{ taxRate: taxScheme === "DOMESTIC" ? 2000 : 0 }],
      });
    }
    const { data: cart } = await shop.customer.cart.quote.post(
      { items: [{ variantId: mill.id, quantity: 1 }] },
      { query: { ...query, country: "US" } },
    );
    expect(cart).toMatchObject({ taxScheme: "EXPORT", taxes: [] });
  });

  test("an order collected overseas is refused, in the cart and at checkout", async () => {
    const shop = await openPickup();
    const dish = await sell(1000, 1000);
    const item = { variantId: dish.id, quantity: 1 };
    const collected = await pickupAt(shop.customer, shop.near, [item]);
    const { error: moved } = await edit(shop.near.id, {
      address: {
        line1: "1 rue de Paris",
        postalCode: "97400",
        city: "Saint-Denis",
        country: "FR",
      },
    });
    expect(moved).toBeNull();
    const refused = await shop.customer.order({
      items: [item],
      delivery: collected,
    });
    expect(refused.error).toMatchObject({
      status: 422,
      value: { code: "PICKUP_VAT_NOT_COMPUTED" },
    });
    const { data: cart } = await shop.customer.cart.quote.post(
      { items: [item] },
      { query: { ...query, delivery: "PICKUP", locationId: shop.near.id } },
    );
    expect(cart).toMatchObject({ taxScheme: null, taxes: [] });
    expect(cart?.blockedBy).toContain("VAT");
  });

  test("a store that sells the stock of a location overseas ships nothing, and still sells what is collected in France", async () => {
    const shop = await openPickup(["near", "far"]);
    const mill = await sell(2000, 1000);
    const items = [{ variantId: mill.id, quantity: 1 }];
    const address = {
      line1: "1 rue de Paris",
      postalCode: "97400",
      city: "Saint-Denis",
      country: "FR" as const,
    };
    const { error: moved } = await edit(shop.far.id, { address });
    expect(moved).toBeNull();
    const overseas = deliveryTo({ country: "FR", postalCode: "97400" });
    const refused = [
      await shop.customer.order({ items, delivery }),
      await shop.customer.order({ items, delivery: overseas }),
    ];
    for (const { error } of refused) {
      expect(error).toMatchObject({
        status: 409,
        value: { code: "SHIPPING_VAT_NOT_COMPUTED" },
      });
    }
    const { data: added } = await shop.customer.cart.quote.post(
      { items },
      { query },
    );
    expect(added).toMatchObject({
      blockedBy: null,
      pickup: { id: shop.near.id },
      pickupLocations: [{ id: shop.near.id }],
      shipping: null,
      taxScheme: "DOMESTIC",
    });
    const { data: home } = await shop.customer.cart.quote.post(
      { items },
      { query: { ...query, delivery: "HOME" } },
    );
    expect(home).toMatchObject({ pickup: null, taxScheme: null, taxes: [] });
    expect(home?.blockedBy).toContain("VAT");
    expect(await shop.collect(items)).toMatchObject({
      taxScheme: "DOMESTIC",
      taxAmount: 167,
    });
    const { error: back } = await edit(shop.far.id, {
      address: { ...address, postalCode: "69002", city: "Lyon" },
    });
    expect(back).toBeNull();
    const { data: shipped } = await shop.customer.order({
      items,
      delivery: overseas,
    });
    expect(shipped?.order).toMatchObject({
      taxScheme: "EXPORT",
      taxAmount: 0,
    });
  });

  test("a parcel that carries VAT never leaves from overseas, even once the order is paid", async () => {
    const [shop, away] = await Promise.all([
      openShop(),
      newLocation("Ailleurs"),
    ]);
    const { error: moved } = await edit(away.id, {
      address: {
        line1: "1 rue de Paris",
        postalCode: "97400",
        city: "Saint-Denis",
        country: "FR",
      },
    });
    expect(moved).toBeNull();
    const pepper = await shop.stockAt({ near: 2 });
    await send(pepper, away, 2);
    const order = await shop.place([{ variantId: pepper.id, quantity: 1 }]);
    expect(order.taxScheme).toBe("DOMESTIC");
    const move = () =>
      orders({ id: order.id })
        .fulfillments({ fulfillmentId: parcelAt(order, shop.near).id })
        .move.post({ locationId: away.id });
    expect((await move()).error).toMatchObject({
      status: 409,
      value: { code: "MOVE_VAT_NOT_COMPUTED" },
    });
    const { error: back } = await edit(away.id, {
      address: {
        line1: "1 rue de Paris",
        postalCode: "69002",
        city: "Lyon",
        country: "FR",
      },
    });
    expect(back).toBeNull();
    expect((await move()).error).toBeNull();
  });

  test("a dish that spoils, collected at the time chosen, keeps its rate, its time and its mark", async () => {
    const shop = await openPickup();
    const dish = await sell(1000, 1100);
    const { error: marked } = await products({ id: dish.productId }).patch(
      { perishable: true },
      { headers: { "x-version": dish.version } },
    );
    expect(marked).toBeNull();
    const items = [{ variantId: dish.id, quantity: 2 }];
    const chosen = await pickupAt(shop.customer, shop.near, items);
    const { data, error } = await shop.customer.order({
      items,
      delivery: chosen,
    });
    expect(error).toBeNull();
    expectDefined(data);
    await payOrder(data.order);
    const { data: paid } = await orders({ id: data.order.id }).get();
    expect(paid).toMatchObject({
      status: "PAID",
      delivery: { method: "PICKUP" },
      pickupAt: chosen.at,
      taxScheme: "DOMESTIC",
      totalAmount: 2200,
      taxes: [{ taxRate: 1000, netAmount: 2000, taxAmount: 200 }],
      items: [{ perishable: true, taxRate: 1000 }],
    });
  });

  test("a rate changed while the customer pays is the one of the order, and never changes it afterwards", async () => {
    const dish = await sell(1000, 1000);
    const change = async (taxRate: ProductModel.taxRate) => {
      const { data } = await products({ id: dish.productId }).get({ query });
      expectDefined(data);
      const { error } = await products({ id: dish.productId }).patch(
        { taxRate },
        { headers: { "x-version": data.version } },
      );
      expect(error).toBeNull();
    };
    stripe.beforeCreate.set(dish.name, async () => {
      stripe.beforeCreate.delete(dish.name);
      await change(550);
    });
    const { order } = await buy([{ variantId: dish.id, quantity: 1 }]);
    expect(order).toMatchObject({
      taxes: [{ taxRate: 550 }],
      totalAmount: 1500,
    });
    await change(2000);
    const { data: later } = await orders({ id: order.id }).get();
    expect(later?.taxes).toEqual(order.taxes);
    expect(later?.items[0]?.taxRate).toBe(550);
  });

  test("the confirmation email shows it by rate", async () => {
    const [pepper, mill] = await Promise.all([
      sell(550, 1000),
      sell(2000, 1000),
    ]);
    const { order } = await buy([
      { variantId: pepper.id, quantity: 1 },
      { variantId: mill.id, quantity: 1 },
    ]);
    await payOrder(order);
    const sent = () =>
      sentEmails.find(({ key }) =>
        key?.endsWith(`/order-confirmed/${order.id}`),
      );
    await waitFor(async () => {
      await Promise.resolve();
      expectDefined(sent());
    });
    expect(sent()?.html).toContain("Dont TVA 5,5");
    expect(sent()?.html).toContain("Dont TVA 20");
    expect(sent()?.html).toContain("FR44732829320");
    expect(sent()?.html).not.toContain("293 B");
  });
});

test("sales to the rest of the EU count without VAT nor what was refunded, by the year they were paid", async () => {
  const shop = await soldIn([
    { country: "BE" },
    { country: "ES" },
    { country: "US" },
  ]);
  const mill = await sell(2000, 1000);
  const before = await orders["eu-sales"].get();
  expect(before.data).toMatchObject({ alertAt: 800_000, limit: 1_000_000 });
  const paidTo = async (address: Partial<OrderModel.shippingAddress>) => {
    const { data } = await shop.customer.order({
      items: [{ variantId: mill.id, quantity: 1 }],
      delivery: deliveryTo(address),
    });
    expectDefined(data);
    await payOrder(data.order);
    return data.order.id;
  };
  await paidTo({ country: "BE", postalCode: "1000" });
  await paidTo({ country: "ES", postalCode: "28001" });
  await paidTo({ country: "ES", postalCode: "35001" });
  await paidTo({ country: "US", postalCode: "10001" });
  const returned = await paidTo({ country: "BE", postalCode: "1000" });
  const refund = await orders({ id: returned }).status.patch({
    status: "REFUNDED",
  });
  expect(refund.error).toBeNull();
  await paidTo({ country: "FR", postalCode: "75001" });
  const old = await paidTo({ country: "BE", postalCode: "1000" });
  const paidAt = new Date();
  paidAt.setFullYear(paidAt.getFullYear() - 1);
  await testDb.db
    .update(orderTable)
    .set({ paidAt })
    .where(eq(orderTable.id, old));
  const after = await orders["eu-sales"].get();
  expect(after.data).toMatchObject({
    thisYear: (before.data?.thisYear ?? 0) + 2500,
    lastYear: (before.data?.lastYear ?? 0) + 1250,
  });
});
