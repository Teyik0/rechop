import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { discountRouter } from "@rechop/server/modules/discounts";
import { eq } from "drizzle-orm";

import { locationTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import { sentEmails } from "../utils/auth-services";
import {
  createSessionCookie,
  delivery,
  expectDefined,
  expectNoDrift,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  randomLowerString,
  runBlocked,
} from "../utils/helper";
import {
  advance,
  edit,
  levelsOf,
  openPickup,
  openShop,
  orders,
  parcelAt,
  pickupAt,
  postPack,
  readLocation,
  SHIPPED,
  stores,
} from "../utils/parcels";
import { hours, pickup, place } from "../utils/pickup-place";
import { createShopper } from "../utils/shoppers";

await mockUtapi();

const query = { locale: LOCALE };

const { discounts } = treaty(discountRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

const emailsOf = (kind: string, id: string) =>
  sentEmails.filter(({ key }) => key?.endsWith(`/${kind}/${id}`));

let stripe: Awaited<ReturnType<typeof mockStripe>>;

beforeAll(async () => {
  stripe = await mockStripe();
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
});

const collectedAt = ({ id }: { id: string }) => ({
  delivery: "PICKUP" as const,
  locationId: id,
});

const ALWAYS_CLOSED = { tue: [], wed: [], thu: [], fri: [], sat: [] };

type Customer = Awaited<ReturnType<typeof openShop>>["customer"];
interface Item {
  quantity: number;
  variantId: string;
}

const quoteOf = (
  customer: Pick<Customer, "cart">,
  items: Item[],
  asked: object = {},
) => customer.cart.quote.post({ items }, { query: { ...query, ...asked } });

describe.concurrent("Pickup at a location", () => {
  test("needs an address and hours, and is told to the shoppers of the stores that sell from it", async () => {
    const shop = await openShop();
    const bare = await edit(shop.near.id, { pickup });
    expect(bare.error).toMatchObject({
      status: 409,
      value: { code: "PICKUP_NEEDS_PLACE" },
    });
    const { data, error } = await edit(shop.near.id, {
      address: place,
      hours,
      pickup,
    });
    expect(error).toBeNull();
    expect(data?.pickup).toEqual(pickup);

    const closed = await edit(shop.near.id, { hours: null });
    expect(closed.error).toMatchObject({
      status: 409,
      value: { code: "PICKUP_NEEDS_PLACE" },
    });
    expect((await readLocation(shop.near.id)).hours).toEqual(hours);

    const pepper = await shop.stockAt({ near: 1 });
    const items = [{ variantId: pepper.id, quantity: 1 }];
    const { data: cart } = await quoteOf(shop.customer, items);
    expect(cart?.pickupLocations).toEqual([
      {
        id: shop.near.id,
        name: shop.near.name,
        address: place,
        hours,
        exceptions: [],
        instructions: pickup.instructions,
        times: expect.any(Array),
        available: true,
      },
    ]);

    const off = await edit(shop.near.id, { hours: null, pickup: null });
    expect(off.data).toMatchObject({ hours: null, pickup: null });
    const { data: after } = await quoteOf(shop.customer, items);
    expect(after?.pickupLocations).toEqual([]);
  });

  test("a cart collected ships for free and is checked against the stock of its location only", async () => {
    const shop = await openPickup(["near", "far"]);
    const pepper = await shop.stockAt({ near: 1, far: 4 }, 900);
    const items = [{ variantId: pepper.id, quantity: 3 }];
    const cartOf = (at: { id: string }) =>
      quoteOf(shop.customer, items, collectedAt(at));

    const { data: shipped } = await quoteOf(shop.customer, items);
    expect(shipped).toMatchObject({
      pickup: null,
      shippingAmount: 500,
      totalAmount: 3200,
      blockedBy: null,
      pickupLocations: [
        { id: shop.near.id, available: false },
        { id: shop.far.id, available: true },
      ],
    });
    const { data: far } = await cartOf(shop.far);
    expect(far).toMatchObject({
      pickup: { id: shop.far.id, available: true },
      shipping: { country: "FR", amount: 500 },
      shippingAmount: 0,
      totalAmount: 2700,
      blockedBy: null,
    });
    const { data: near } = await cartOf(shop.near);
    expect(near).toMatchObject({
      pickup: { id: shop.near.id, available: false },
      lines: [{ issue: "INSUFFICIENT_STOCK", available: 1 }],
      blockedBy: expect.stringContaining("Insufficient stock"),
    });

    const refused = await shop.customer.checkout.post(
      { delivery: await pickupAt(shop.customer, shop.near, items), items },
      { query },
    );
    expect(refused.error).toMatchObject({
      status: 409,
      value: { code: "INSUFFICIENT_STOCK" },
    });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 1, reserved: 0 },
      [shop.far.id]: { onHand: 4, reserved: 0 },
    });
  });

  test("a location the store does not offer is refused, in the cart and at checkout", async () => {
    const [shop, other] = await Promise.all([openPickup(), openPickup()]);
    const pepper = await shop.stockAt({ near: 2 });
    const items = [{ variantId: pepper.id, quantity: 1 }];
    for (const { id } of [shop.far, other.near, { id: Bun.randomUUIDv7() }]) {
      // biome-ignore lint/performance/noAwaitInLoops: one cart
      const { data } = await quoteOf(shop.customer, items, collectedAt({ id }));
      expect(data).toMatchObject({
        pickup: null,
        blockedBy: expect.stringContaining("cannot collect"),
      });
      const { error } = await shop.customer.checkout.post(
        { delivery: await pickupAt(shop.customer, { id }, items), items },
        { query },
      );
      expect(error).toMatchObject({
        status: 422,
        value: { code: "PICKUP_NOT_OFFERED", field: "delivery.locationId" },
      });
    }
  });

  test("an order collected promises the time chosen, not days, and a time no longer possible is refused with those left", async () => {
    const shop = await openPickup();
    const pepper = await shop.stockAt({ near: 2 }, 900);
    const items = [{ variantId: pepper.id, quantity: 1 }];
    const chosen = await pickupAt(shop.customer, shop.near, items);
    const collect = (at: Date) =>
      shop.customer.checkout.post(
        {
          items,
          delivery: { ...chosen, at },
          expected: { total: 900, currency: "EUR" },
        },
        { query },
      );
    const gone = {
      status: 409,
      value: {
        code: "PICKUP_TIME_GONE",
        times: expect.arrayContaining([chosen.at]),
      },
    };
    const minute = 60_000;
    for (const off of [
      new Date(),
      new Date(chosen.at.getTime() + minute),
      new Date(chosen.at.getTime() + 15 * minute),
    ]) {
      // biome-ignore lint/performance/noAwaitInLoops: one cart
      expect((await collect(off)).error).toMatchObject(gone);
    }
    const close = async () => {
      const { error } = await edit(shop.near.id, {
        hours: { ...hours, week: { ...hours.week, ...ALWAYS_CLOSED } },
      });
      expect(error).toBeNull();
    };
    stripe.beforeCreate.set(pepper.productName, close);
    expect((await collect(chosen.at)).error).toMatchObject({
      status: 409,
      value: { code: "PICKUP_TIME_GONE", times: [] },
    });
    stripe.beforeCreate.delete(pepper.productName);
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 2, reserved: 0 },
    });
    await edit(shop.near.id, { hours });

    const { data } = await collect(chosen.at);
    expect(data?.order).toMatchObject({
      termsId: expect.any(String),
      maxDays: null,
      pickupAt: chosen.at,
      delivery: { method: "PICKUP", timeZone: hours.timeZone },
    });
    const page = JSON.stringify(
      stripe.create.mock.calls.findLast((call) =>
        JSON.stringify(call).includes(pepper.productName),
      ),
    );
    expect(page).toContain("18:45");
    expect(page).not.toContain("Livraison sous");
  });

  test("a delivery is one method with what it needs: anything else is refused, naming the field", async () => {
    const shop = await openPickup();
    const pepper = await shop.stockAt({ near: 1 });
    const items = [{ variantId: pepper.id, quantity: 1 }];
    const { address } = delivery;
    const { at, locationId } = await pickupAt(shop.customer, shop.near, items);
    const checkout = async (sent: object) => {
      const { error } = await shop.customer.checkout.post(
        { delivery: sent as typeof delivery, items },
        { query },
      );
      expectDefined(error);
      return [error.status, (error.value as { property?: string }).property];
    };
    expect(
      await Promise.all(
        [
          { method: "PICKUP" },
          { method: "PICKUP", locationId: "near", at },
          { method: "PICKUP", locationId },
          { method: "PICKUP", locationId, at: "19 h 30" },
          { method: "PICKUP", locationId, at, address },
          { method: "HOME", locationId, address },
          { method: "HOME", address: { ...address, postalCode: "750" } },
          { method: "MAIL", address },
        ].map(checkout),
      ),
    ).toEqual([
      [422, "/delivery/locationId"],
      [422, "/delivery/locationId"],
      [422, "/delivery/at"],
      [422, "/delivery/at"],
      [422, "/delivery/address"],
      [422, "/delivery/locationId"],
      [422, "/delivery/address"],
      [422, "/delivery/method"],
    ]);

    const priced = async (sent: object) => {
      const { error, status } = await quoteOf(shop.customer, items, sent);
      return [
        status,
        (error?.value as { property?: string } | undefined)?.property,
      ];
    };
    expect(
      await Promise.all(
        [
          { delivery: "HOME" },
          { delivery: "HOME", country: "FR" },
          { delivery: "PICKUP", locationId },
          { delivery: "PICKUP" },
          { delivery: "PICKUP", locationId, country: "FR" },
          { locationId },
        ].map(priced),
      ),
    ).toEqual([
      [200, undefined],
      [200, undefined],
      [200, undefined],
      [422, "/locationId"],
      [422, "/country"],
      [422, "/delivery"],
    ]);
  });

  test("an order to collect is one parcel at its location, ready then collected, never shipped nor moved", async () => {
    const shop = await openPickup(["far"]);
    const pepper = await shop.stockAt({ near: 5, far: 5 }, 900);
    const order = await shop.collectPaid(
      [{ variantId: pepper.id, quantity: 2 }],
      shop.far,
    );
    expect(order).toMatchObject({
      shippingAmount: 0,
      totalAmount: 1800,
      delivery: {
        method: "PICKUP",
        locationId: shop.far.id,
        name: shop.far.name,
        address: place,
        instructions: pickup.instructions,
        timeZone: hours.timeZone,
      },
      pickupAt: expect.any(Date),
      fulfillments: [{ location: { id: shop.far.id }, status: "PENDING" }],
    });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 5, reserved: 0 },
      [shop.far.id]: { onHand: 5, reserved: 2 },
    });
    const parcel = parcelAt(order, shop.far);
    const [confirmed] = emailsOf("order-confirmed", order.id);
    expect(confirmed?.html).toContain("8 rue Mercière");
    expect(confirmed?.html).toContain("18:45");
    expect(confirmed?.html).toContain("Gratuit");
    expect(confirmed?.html).not.toContain("Offerte");

    const early = await advance(order, parcel.id, { status: "DELIVERED" });
    expect(early.error).toMatchObject({
      status: 409,
      value: { code: "INVALID_FULFILLMENT_TRANSITION" },
    });
    const ready = await advance(order, parcel.id, { status: "PREPARED" });
    expect(ready.data).toMatchObject({
      shipping: "PREPARED",
      fulfillments: [{ status: "PREPARED", notEmailed: false }],
    });
    const told = emailsOf("order-ready", parcel.id);
    expect(told).toHaveLength(1);
    expect(told[0]?.subject).toContain("est prête");
    expect(told[0]?.html).toContain("Sonnez à la porte bleue");
    expect(told[0]?.html).toContain("Retrait prévu");
    expect(told[0]?.html).toContain("10:00");

    const shipped = await advance(order, parcel.id, SHIPPED);
    expect(shipped.error).toMatchObject({
      status: 409,
      value: { code: "PICKUP_NOT_SHIPPED" },
    });
    const moved = await orders({ id: order.id })
      .fulfillments({ fulfillmentId: parcel.id })
      .move.post({ locationId: shop.near.id });
    expect(moved.error).toMatchObject({
      status: 409,
      value: { code: "PICKUP_NOT_MOVABLE" },
    });

    const collected = await advance(order, parcel.id, { status: "DELIVERED" });
    expect(collected.data).toMatchObject({
      shipping: "DELIVERED",
      fulfillments: [
        {
          status: "DELIVERED",
          shippedAt: null,
          deliveredAt: expect.any(Date),
          trackingNumber: null,
        },
      ],
    });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.far.id]: { onHand: 3, reserved: 0 },
    });
    expect(emailsOf("order-shipped", parcel.id)).toEqual([]);
  });

  test("shows the shopper where to collect, not the buyer's data of another order", async () => {
    const shop = await openPickup();
    const pepper = await shop.stockAt({ near: 2 });
    await shop.collectPaid([{ variantId: pepper.id, quantity: 1 }]);
    const { data } = await shop.customer.orders.get({ query: {} });
    expect(data).toMatchObject([
      {
        delivery: {
          method: "PICKUP",
          name: shop.near.name,
          instructions: pickup.instructions,
        },
        fulfillments: [{ status: "PENDING" }],
      },
    ]);
  });

  test("keeps the place of an order as it was, and lets it be collected once pickup is off", async () => {
    const shop = await openPickup();
    const pepper = await shop.stockAt({ near: 2 });
    const order = await shop.collectPaid([
      { variantId: pepper.id, quantity: 1 },
    ]);
    const { error } = await edit(shop.near.id, {
      name: `${shop.near.name} bis`,
      hours: null,
      pickup: null,
    });
    expect(error).toBeNull();
    const parcel = parcelAt(order, shop.near);
    const { data } = await advance(order, parcel.id, { status: "PREPARED" });
    expect(data?.delivery).toEqual(order.delivery);
    expect(emailsOf("order-ready", parcel.id)).toHaveLength(1);
    const collected = await advance(order, parcel.id, { status: "DELIVERED" });
    expect(collected.error).toBeNull();
  });

  test("a checkout after a pickup, without an address, ships to the last address delivered", async () => {
    const shop = await openPickup();
    const pepper = await shop.stockAt({ near: 5 });
    const items = [{ variantId: pepper.id, quantity: 1 }];
    const first = await shop.collectPaid(items);
    expect(first.delivery.method).toBe("PICKUP");
    const without = await shop.customer.order({ items });
    expect(without.error).toMatchObject({
      status: 422,
      value: { code: "SHIPPING_ADDRESS_REQUIRED" },
    });
    await shop.place(items);
    await shop.collectPaid(items);
    const again = await shop.customer.order({ items });
    expect(again.data?.order.delivery).toEqual(delivery);
    const { data: collected } = await shop.customer.orders.get({
      query: { delivery: "PICKUP" },
    });
    expect(collected?.map((order) => order.delivery.method)).toEqual([
      "PICKUP",
      "PICKUP",
    ]);
  });

  test("a new checkout frees the stock its own earlier pickup held", async () => {
    const shop = await openPickup();
    const pepper = await shop.stockAt({ near: 2 });
    const items = [{ variantId: pepper.id, quantity: 2 }];
    const first = await shop.collect(items);
    const { data: cart } = await quoteOf(
      shop.customer,
      items,
      collectedAt(shop.near),
    );
    expect(cart).toMatchObject({
      blockedBy: null,
      pickupLocations: [{ available: true }],
    });
    const second = await shop.collect(items);
    const { data: replaced } = await orders({ id: first.id }).get();
    expect(replaced?.status).toBe("CANCELLED");
    expect(second.status).toBe("PENDING");
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 2, reserved: 2 },
    });
  });

  test("a pack is collected only where all its items are", async () => {
    const shop = await openPickup(["near", "far"]);
    const [pepper, salt] = await Promise.all([
      shop.stockAt({ near: 2, far: 2 }),
      shop.stockAt({ far: 2 }),
    ]);
    const duo = await postPack([
      { quantity: 1, options: [{ variantId: pepper.id }] },
      { quantity: 1, options: [{ variantId: salt.id }] },
    ]);
    const { data: cart } = await quoteOf(shop.customer, [
      { variantId: duo.id, quantity: 1 },
    ]);
    expect(cart?.pickupLocations).toMatchObject([
      { id: shop.near.id, available: false },
      { id: shop.far.id, available: true },
    ]);
    const order = await shop.collectPaid(
      [{ variantId: duo.id, quantity: 1 }],
      shop.far,
    );
    expect(order.fulfillments).toHaveLength(1);
  });

  test("a store that ships nowhere sells to customers who collect", async () => {
    const shop = await openPickup();
    const pepper = await shop.stockAt({ near: 2 }, 900);
    const { data: store } = await stores({ storeId: shop.store.id }).get();
    expectDefined(store);
    const { error } = await stores({ storeId: store.id }).patch(
      { shipping: { delete: ["FR"] } },
      { headers: { "x-version": store.version } },
    );
    expect(error).toBeNull();
    const items = [{ variantId: pepper.id, quantity: 1 }];
    const { data: cart } = await quoteOf(shop.customer, items);
    expect(cart).toMatchObject({
      shipping: null,
      pickup: { id: shop.near.id },
      totalAmount: 900,
      blockedBy: null,
    });
    const { data: shipped } = await quoteOf(shop.customer, items, {
      delivery: "HOME",
    });
    expect(shipped).toMatchObject({
      pickup: null,
      pickupLocations: [{ id: shop.near.id, available: true }],
      blockedBy: "This store does not ship anywhere yet.",
    });
    const { data } = await shop.customer.checkout.post(
      { delivery: await pickupAt(shop.customer, shop.near, items), items },
      { query },
    );
    expect(data?.order.totalAmount).toBe(900);
  });

  test("filters and counts the orders to collect apart from those to ship", async () => {
    const shop = await openPickup();
    const pepper = await shop.stockAt({ near: 6 });
    const items = [{ variantId: pepper.id, quantity: 1 }];
    const shipped = await shop.place(items);
    const ready = await shop.collectPaid(items);
    const waiting = await shop.collectPaid(items);
    await advance(shipped, parcelAt(shipped, shop.near).id, {
      status: "PREPARED",
    });
    await advance(ready, parcelAt(ready, shop.near).id, { status: "PREPARED" });

    const { data: facets } = await orders.facets.get({
      query: { storeId: shop.store.id },
    });
    expect(facets).toMatchObject({
      toPrepare: 1,
      toShip: 1,
      toPickUp: 1,
      prepared: { HOME: 1, PICKUP: 1 },
      shipping: { PENDING: 1, PREPARED: 2 },
    });
    const { data: collected } = await orders.get({
      query: { storeId: shop.store.id, delivery: "PICKUP" },
    });
    expect(collected?.map(({ id }) => id)).toEqual([waiting.id, ready.id]);
    const { data: toCollect } = await orders.get({
      query: {
        storeId: shop.store.id,
        delivery: "PICKUP",
        shipping: ["PREPARED"],
      },
    });
    expect(toCollect?.map(({ id }) => id)).toEqual([ready.id]);
  });

  test("a refund before collection puts the stock back at the location and sends no ready email", async () => {
    const shop = await openPickup();
    const pepper = await shop.stockAt({ near: 2 });
    const order = await shop.collectPaid([
      { variantId: pepper.id, quantity: 2 },
    ]);
    const { error } = await orders({ id: order.id }).status.patch({
      status: "REFUNDED",
    });
    expect(error).toBeNull();
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 2, reserved: 0 },
    });
    const refused = await advance(order, parcelAt(order, shop.near).id, {
      status: "PREPARED",
    });
    expect(refused.error).toMatchObject({ value: { code: "ORDER_NOT_PAID" } });
  });
});

describe.concurrent("Pickup under concurrency", () => {
  test("two customers collecting the last unit of a location: one gets it, though another location has some", async () => {
    const shop = await openPickup(["near", "far"]);
    const pepper = await shop.stockAt({ near: 1, far: 3 });
    const second = await (
      await createShopper(testDb)
    ).shopAt(originOf(`${shop.store.handle}.example.com`), shop.store.id);
    const items = [{ variantId: pepper.id, quantity: 1 }];
    const body = {
      items,
      delivery: await pickupAt(shop.customer, shop.near, items),
    };
    const results = await Promise.all([
      shop.customer.order(body),
      second.order(body),
    ]);
    expect(results.filter(({ data }) => data)).toHaveLength(1);
    expect(
      results.flatMap(({ error }) => (error ? [error.status] : [])),
    ).toEqual([409]);
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 1, reserved: 1 },
      [shop.far.id]: { onHand: 3, reserved: 0 },
    });
  });

  test("a checkout waiting on a location whose pickup is turned off is refused, and holds nothing", async () => {
    const shop = await openPickup();
    const pepper = await shop.stockAt({ near: 3 });
    const items = [{ variantId: pepper.id, quantity: 1 }];
    const chosen = await pickupAt(shop.customer, shop.near, items);
    const { data, error } = await runBlocked(
      testDb,
      (tx) =>
        tx
          .update(locationTable)
          .set({ pickup: null })
          .where(eq(locationTable.id, shop.near.id)),
      () => shop.customer.checkout.post({ delivery: chosen, items }, { query }),
      () => Promise.resolve(),
    );
    expect(data).toBeNull();
    expect(error).toMatchObject({
      status: 422,
      value: { code: "PICKUP_NOT_OFFERED" },
    });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 3, reserved: 0 },
    });
  });

  test("a location renamed while a checkout waits on it blocks neither", async () => {
    const shop = await openPickup();
    const pepper = await shop.stockAt({ near: 3 });
    const items = [{ variantId: pepper.id, quantity: 1 }];
    const name = `${shop.near.name} bis`;
    const here = eq(locationTable.id, shop.near.id);
    const chosen = await pickupAt(shop.customer, shop.near, items);
    const { data, error } = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: locationTable.id })
          .from(locationTable)
          .where(here)
          .for("no key update"),
      () => shop.customer.checkout.post({ delivery: chosen, items }, { query }),
      (tx) => tx.update(locationTable).set({ name }).where(here),
    );
    expect(error).toBeNull();
    expect(data?.order.delivery).toMatchObject({ method: "PICKUP", name });
  });

  test("a free shipping code neither refuses a pickup nor is used by it", async () => {
    const shop = await openPickup();
    const pepper = await shop.stockAt({ near: 3 }, 900);
    const code = `PORT${randomLowerString(8).toUpperCase()}`;
    const { data: discount } = await discounts.post({
      translations: named("port offert"),
      codes: { code },
      kind: "FREE_SHIPPING",
      appliesTo: "ORDER",
      storeIds: [shop.store.id],
    });
    expectDefined(discount);
    const items = [{ variantId: pepper.id, quantity: 1 }];
    const { data: shipped } = await shop.customer.cart.quote.post(
      { items, discountCode: code },
      { query },
    );
    expect(shipped).toMatchObject({
      blockedBy: null,
      discount: { code, problem: null },
      totalAmount: 900,
    });
    const { data: collected } = await shop.customer.cart.quote.post(
      { items, discountCode: code },
      { query: { ...query, ...collectedAt(shop.near) } },
    );
    expect(collected).toMatchObject({
      blockedBy: null,
      discount: { code, problem: expect.stringContaining("not used") },
      totalAmount: 900,
    });
    const { data: placed, error } = await shop.customer.checkout.post(
      {
        delivery: await pickupAt(shop.customer, shop.near, items),
        items,
        discountCode: code,
      },
      { query },
    );
    expect(error).toBeNull();
    expect(placed?.order).toMatchObject({
      discountCode: null,
      totalAmount: 900,
    });
    const { data: after } = await discounts({ id: discount.id }).get();
    expect(after?.codes).toMatchObject([{ code, used: 0 }]);
  });
});
