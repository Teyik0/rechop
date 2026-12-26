import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { LIMITS } from "@rechop/server/lib/rate-limit";
import { carrierRouter } from "@rechop/server/modules/carriers";
import { discountRouter } from "@rechop/server/modules/discounts";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import { withdrawalRouter } from "@rechop/server/modules/withdrawals";

import { rateLimitTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import { sentEmails } from "../utils/auth-services";
import {
  beforeSearch,
  boxtalAccount,
  LOCKER,
  near,
  OUTAGE_POSTAL_CODE,
  searches,
  TOBACCO,
} from "../utils/boxtal";
import { guestAt, orderRow, proveSite } from "../utils/guests";
import {
  createSessionCookie,
  delivery,
  expectDefined,
  expectNoDrift,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  payOrder,
  waitFor,
} from "../utils/helper";
import {
  advance,
  levelsOf,
  openPickup,
  openShop,
  orders,
  parcelAt,
  pickupAt,
  SHIPPED,
  stores,
} from "../utils/parcels";

await mockUtapi();

const query = { locale: LOCALE };
const owner = { headers: { cookie: await createSessionCookie(testDb) } };
const { discounts } = treaty(discountRouter, owner);
const account = treaty(carrierRouter, owner)["carrier-account"];

const emailsOf = (kind: string, id: string) =>
  sentEmails.filter(({ key }) => key?.endsWith(`/${kind}/${id}`));

let stripe: Awaited<ReturnType<typeof mockStripe>>;

beforeAll(async () => {
  stripe = await mockStripe();
  const { error } = await account.put(boxtalAccount());
  expect(error).toBeNull();
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
});

const SAVED_MOBILE = /^\+33[67]12345678$/u;

type Relay = Extract<OrderModel.deliveryChoice, { method: "RELAY" }>;

const recipient = {
  firstName: " Aïcha ",
  lastName: "Benali",
  phone: "06 12 34 56 78",
};

const locker: Relay = {
  method: "RELAY",
  point: { network: "MONDIAL_RELAY", code: LOCKER, near },
  recipient,
};

const priceRelay = async (storeId: string, relayAmount: number | null) => {
  const shop = stores({ storeId });
  const { data: store } = await shop.get();
  expectDefined(store);
  const { data, error } = await shop.patch(
    {
      shipping: {
        update: [{ country: "FR", amount: 500, maxDays: 5, relayAmount }],
      },
    },
    { headers: { "x-version": store.version } },
  );
  expect(error).toBeNull();
  return data;
};

const withRelay = async <Shop extends Awaited<ReturnType<typeof openShop>>>(
  opened: Promise<Shop>,
) => {
  const shop = await opened;
  await priceRelay(shop.store.id, 390);
  const fill = async () => {
    const variant = await shop.stockAt({ near: 5, far: 5 }, 900);
    const { data, error } = await shop.customer.cart.patch(
      { items: { add: [{ variantId: variant.id, quantity: 1 }] } },
      { query },
    );
    expect(error).toBeNull();
    expectDefined(data);
    return { cart: data, variant };
  };
  const pay = (
    to: OrderModel.deliveryChoice = locker,
    body: Partial<OrderModel.checkoutBody> = {},
  ) => shop.customer.checkout.post({ ...body, delivery: to }, { query });
  const ship = async (to: OrderModel.deliveryChoice = locker) => {
    const { variant } = await fill();
    const { data, error } = await pay(to);
    expect(error).toBeNull();
    expectDefined(data);
    await payOrder(data.order);
    const { data: order } = await orders({ id: data.order.id }).get();
    expectDefined(order);
    return { order, variant };
  };
  return { ...shop, fill, pay, ship };
};

const openRelay = () => withRelay(openShop());

describe.concurrent("Delivery to a relay point", () => {
  test("the cart offers it at its own price, whatever country it is priced for", async () => {
    const shop = await openRelay();
    const { cart } = await shop.fill();
    expect(cart).toMatchObject({
      deliveryMethod: "HOME",
      relay: { amount: 390 },
      shipping: { country: "FR", amount: 500 },
      shippingAmount: 500,
      totalAmount: 1400,
    });
    const { data: relay } = await shop.customer.cart.get({
      query: { ...query, delivery: "RELAY" },
    });
    expect(relay).toMatchObject({
      deliveryMethod: "RELAY",
      relay: { amount: 390 },
      shipping: { country: "FR", amount: 500 },
      shippingAmount: 390,
      totalAmount: 1290,
      blockedBy: null,
    });
    const { data: belgium } = await shop.customer.cart.get({
      query: { ...query, country: "BE" },
    });
    expect(belgium).toMatchObject({ relay: { amount: 390 }, shipping: null });
  });

  test("an order goes to the point as Boxtal describes it, for the person who collects it", async () => {
    const shop = await openRelay();
    const { order, variant } = await shop.ship();
    const place = {
      network: "MONDIAL_RELAY" as const,
      code: LOCKER,
      name: "LOCKER 24/7 BELLECOUR",
      address: {
        line1: "14 PLACE BELLECOUR",
        postalCode: near.postalCode,
        city: "LYON",
        country: "FR",
      },
      position: { latitude: 45.7601, longitude: 4.8335 },
    };
    const relay = {
      ...place,
      recipient: {
        firstName: "Aïcha",
        lastName: "Benali",
        phone: "+33612345678",
      },
    };
    expect(order).toMatchObject({
      status: "PAID",
      shippingAmount: 390,
      totalAmount: 1290,
      maxDays: 5,
      fulfillments: [{ location: { id: shop.near.id }, status: "PENDING" }],
    });
    expect(order.delivery).toEqual({ method: "RELAY", ...relay });
    const row = await testDb.db.query.order.findFirst({
      columns: {
        delivery: true,
        pickup: true,
        relay: true,
        shippingAddress: true,
      },
      where: { id: order.id },
    });
    expect(row).toEqual({
      delivery: "RELAY",
      pickup: null,
      relay,
      shippingAddress: null,
    });
    expect(await levelsOf(variant.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 5, reserved: 1 },
    });
    const { data: mine } = await shop.customer.orders.get({ query: {} });
    expect(mine?.[0]?.delivery).toEqual({ method: "RELAY", ...relay });

    const [confirmed] = emailsOf("order-confirmed", order.id);
    for (const shown of [
      "Mondial Relay",
      "LOCKER 24/7 BELLECOUR",
      "14 PLACE BELLECOUR",
    ]) {
      expect(confirmed?.html).toContain(shown);
    }
  });

  test("its parcel moves, ships with a tracking number and is delivered, like one sent home", async () => {
    const shop = await openRelay();
    const { order, variant } = await shop.ship();
    const { data: moved } = await orders({ id: order.id })
      .fulfillments({ fulfillmentId: parcelAt(order, shop.near).id })
      .move.post({ locationId: shop.far.id });
    expectDefined(moved);
    expect(await levelsOf(variant.inventoryId)).toMatchObject({
      [shop.near.id]: { reserved: 0 },
      [shop.far.id]: { reserved: 1 },
    });

    const { id } = parcelAt(moved, shop.far);
    const ready = await advance(order, id, { status: "PREPARED" });
    expect(ready.data?.shipping).toBe("PREPARED");
    expect(emailsOf("order-ready", id)).toEqual([]);
    const early = await advance(order, id, { status: "DELIVERED" });
    expect(early.error?.status).toBe(409);
    const shipped = await advance(order, id, SHIPPED);
    expect(shipped.data?.shipping).toBe("SHIPPED");
    const [told] = emailsOf("order-shipped", id);
    expect(told?.html).toContain("LOCKER 24/7 BELLECOUR");
    expect(told?.html).toContain("Mondial Relay");
    expect(told?.html).toContain(SHIPPED.trackingNumber);
    const delivered = await advance(order, id, { status: "DELIVERED" });
    expect(delivered.data?.shipping).toBe("DELIVERED");
  });

  test("its customer withdraws from it, gets a receipt, and is refunded its delivery too", async () => {
    const shop = await openRelay();
    const { order } = await shop.ship();
    const { email } = order.customer;
    const offered = await shop.customer.orders.get({ query: {} });
    expect(offered.data).toMatchObject([
      { delivery: { method: "RELAY" }, withdrawable: true },
    ]);
    const { error, status } = await treaty(withdrawalRouter)
      .stores({ storeId: shop.store.id })
      .withdrawals.post(
        { name: "Aïcha Benali", email, orderNumber: order.number },
        { query },
      );
    expect(error).toBeNull();
    expect(status).toBe(201);

    const listed = await orders.get({
      query: { storeId: shop.store.id, withdrawal: "OPEN" },
    });
    expect(listed.data).toMatchObject([
      {
        id: order.id,
        delivery: { method: "RELAY", code: LOCKER },
        withdrawals: [{ email, items: [], open: true }],
      },
    ]);
    const [withdrawal] = listed.data?.[0]?.withdrawals ?? [];
    expectDefined(withdrawal);
    await waitFor(() =>
      Promise.resolve(
        expect(emailsOf("withdrawal-received", withdrawal.id)).toMatchObject([
          { to: email },
        ]),
      ),
    );

    const refunded = await orders({ id: order.id }).status.patch({
      status: "REFUNDED",
    });
    expect(refunded.data).toMatchObject({
      refundedAmount: order.subtotalAmount + 390,
      status: "REFUNDED",
      withdrawals: [{ open: false }],
    });
  });

  test("a customer without an account finds a point on the merchant's own site and orders to it", async () => {
    const shop = await openRelay();
    const { variant } = await shop.fill();
    const { origin, pages } = await proveSite({ storeId: shop.store.id });
    const headers = { origin };
    const guest = guestAt(shop.store.id, headers);
    const items = [{ variantId: variant.id, quantity: 1 }];
    const { data: cart } = await guest.cart.quote.post(
      { items },
      { query: { ...query, delivery: "RELAY" } },
    );
    expect(cart).toMatchObject({
      deliveryMethod: "RELAY",
      relay: { amount: 390 },
      totalAmount: 1290,
    });
    const found = await treaty(carrierRouter, { headers })
      .stores({ storeId: shop.store.id })
      ["relay-points"].post({ near });
    expect(found.data?.map(({ code }) => code)).toContain(LOCKER);
    const placed = await guest.order({ items, delivery: locker, ...pages });
    await payOrder(placed);
    const { data: order } = await orders({ id: placed.id }).get();
    expect(order).toMatchObject({
      status: "PAID",
      delivery: { method: "RELAY", code: LOCKER },
      shippingAmount: 390,
    });
    const abandoned = await guest.order({ items, delivery: locker, ...pages });
    await orders({ id: abandoned.id }).status.patch({ status: "CANCELLED" });
    expect((await orderRow(abandoned.id)).relay).toMatchObject({
      code: LOCKER,
      recipient: null,
    });
  });

  test("a point no longer listed, or of the other network, is refused before anything is placed", async () => {
    const shop = await openRelay();
    const { variant } = await shop.fill();
    const refused = await Promise.all([
      shop.pay({ ...locker, point: { ...locker.point, code: "999999" } }),
      shop.pay({ ...locker, point: { ...locker.point, code: TOBACCO } }),
    ]);
    for (const { error } of refused) {
      expect(error).toMatchObject({
        status: 422,
        value: { code: "RELAY_POINT_GONE" },
      });
    }
    const { data: placed } = await shop.customer.orders.get({ query: {} });
    expect(placed).toEqual([]);
    expect(await levelsOf(variant.inventoryId)).toMatchObject({
      [shop.near.id]: { reserved: 0 },
    });
    const tobacco = await shop.pay({
      ...locker,
      point: { network: "CHRONOPOST", code: TOBACCO, near },
    });
    expect(tobacco.data?.order).toMatchObject({
      delivery: { network: "CHRONOPOST", name: "TABAC DES CELESTINS" },
      shippingAmount: 390,
    });
  });

  test("while Boxtal does not answer, the order still ships home or waits at a pickup location", async () => {
    const shop = await withRelay(openPickup());
    await shop.fill();
    const relay = await shop.pay({
      ...locker,
      point: { ...locker.point, near: { postalCode: OUTAGE_POSTAL_CODE } },
    });
    expect(relay.error).toMatchObject({
      status: 503,
      value: { code: "RELAY_UNAVAILABLE" },
    });
    const home = await shop.pay(delivery);
    expect(home.data?.order).toMatchObject({
      delivery: { method: "HOME" },
      shippingAmount: 500,
    });
    const pickup = await shop.pay(await pickupAt(shop.customer, shop.near));
    expect(pickup.data?.order).toMatchObject({
      delivery: { method: "PICKUP" },
      shippingAmount: 0,
    });
  });

  test("a price removed while Boxtal answers refuses the order: nothing waits on Boxtal", async () => {
    const shop = await openRelay();
    const { variant } = await shop.fill();
    const postalCode = "69003";
    beforeSearch.set(postalCode, () => priceRelay(shop.store.id, null));
    const { error } = await shop.pay({
      ...locker,
      point: { ...locker.point, near: { postalCode } },
    });
    expect(error).toMatchObject({
      status: 409,
      value: { code: "RELAY_NOT_OFFERED" },
    });
    expect(await levelsOf(variant.inventoryId)).toMatchObject({
      [shop.near.id]: { reserved: 0 },
    });
    const { data: cart } = await shop.customer.cart.get({
      query: { ...query, delivery: "RELAY" },
    });
    expect(cart).toMatchObject({
      deliveryMethod: "HOME",
      relay: null,
      blockedBy: expect.stringContaining("relay points"),
    });
  });

  test("free shipping covers it, whatever delivery the cart is priced for", async () => {
    const shop = await withRelay(openPickup());
    const { error } = await discounts.post({
      translations: named("port offert"),
      automatic: true,
      kind: "FREE_SHIPPING",
      appliesTo: "ORDER",
      storeIds: [shop.store.id],
    });
    expect(error).toBeNull();
    const { cart: home } = await shop.fill();
    const { data: pickup } = await shop.customer.cart.get({
      query: { ...query, delivery: "PICKUP", locationId: shop.near.id },
    });
    for (const cart of [home, pickup]) {
      expect(cart?.relay).toEqual({ amount: 0 });
    }
    const { order } = await shop.ship();
    expect(order).toMatchObject({
      shippingAmount: 0,
      totalAmount: 1800,
      delivery: { method: "RELAY" },
    });
  });

  test("a price removed while Stripe answers refuses the order once the store is locked", async () => {
    const shop = await openRelay();
    const { cart, variant } = await shop.fill();
    stripe.beforeCreate.set(cart.lines[0]?.productName ?? "", () =>
      priceRelay(shop.store.id, null),
    );
    const { error } = await shop.pay();
    expect(error).toMatchObject({
      status: 409,
      value: { code: "RELAY_NOT_OFFERED" },
    });
    expect(await levelsOf(variant.inventoryId)).toMatchObject({
      [shop.near.id]: { reserved: 0 },
    });
  });

  test("a customer who tries points without end is stopped before Boxtal, and can still ship home", async () => {
    const shop = await openRelay();
    await shop.fill();
    await testDb.db.insert(rateLimitTable).values({
      key: `relay:checkout:${shop.store.id}:${shop.customer.userId}`,
      count: LIMITS["relay:checkout"].max,
      resetAt: new Date(Date.now() + 3_600_000),
    });
    const postalCode = "69004";
    const { error } = await shop.pay({
      ...locker,
      point: { ...locker.point, near: { postalCode } },
    });
    expect(error).toMatchObject({
      status: 429,
      value: { code: "RELAY_LIMIT_REACHED" },
    });
    expect(
      searches.filter(({ query: sent }) => sent.get("postalCode") === "69004"),
    ).toEqual([]);
    expect((await shop.pay(delivery)).error).toBeNull();
  });

  test.each([
    "0612345678",
    "07.12.34.56.78",
    "+33 6 12 34 56 78",
    "0033612345678",
    "+33 (0)6 12 34 56 78",
  ])("takes the mobile %p", async (phone) => {
    const shop = await openRelay();
    await shop.fill();
    const { data } = await shop.pay({
      ...locker,
      recipient: { ...recipient, phone },
    });
    expect(data?.order.delivery).toMatchObject({
      recipient: { phone: expect.stringMatching(SAVED_MOBILE) },
    });
  });

  test("names what is missing or wrong in a relay delivery", async () => {
    const shop = await openRelay();
    await shop.fill();
    const checkout = async (sent: object) => {
      const { error } = await shop.pay(sent as Relay);
      expectDefined(error);
      return [error.status, (error.value as { property?: string }).property];
    };
    const { point } = locker;
    expect(
      await Promise.all(
        [
          { method: "RELAY", point },
          { ...locker, recipient: { ...recipient, phone: "01 99 00 12 34" } },
          { ...locker, recipient: { ...recipient, phone: "+32 470 12 34 56" } },
          { ...locker, recipient: { ...recipient, lastName: " " } },
          { method: "RELAY", recipient },
          { ...locker, point: { ...point, network: "RELAIS_COLIS" } },
          { ...locker, point: { ...point, near: { postalCode: "6900" } } },
          { ...locker, address: delivery.address },
        ].map(checkout),
      ),
    ).toEqual([
      [422, "/delivery/recipient"],
      [422, "/delivery/recipient/phone"],
      [422, "/delivery/recipient/phone"],
      [422, "/delivery/recipient/lastName"],
      [422, "/delivery/point"],
      [422, "/delivery/point/network"],
      [422, "/delivery/point/near/postalCode"],
      [422, "/delivery/address"],
    ]);
  });

  test("refuses a name Postgres cannot store as a mistake of the request", async () => {
    const shop = await openRelay();
    await shop.fill();
    const { error } = await shop.pay({
      ...locker,
      recipient: { ...recipient, lastName: "Ben\u0000ali" },
    });
    expect(error).toMatchObject({
      status: 400,
      value: { code: "INVALID_TEXT" },
    });
  });

  test("the address of the next order is never the one of a relay point", async () => {
    const shop = await openRelay();
    await shop.ship();
    await shop.fill();
    const without = await shop.customer.checkout.post({}, { query });
    expect(without.error).toMatchObject({
      status: 422,
      value: { code: "SHIPPING_ADDRESS_REQUIRED" },
    });
  });

  test("orders filter by any delivery, and count a relay parcel as one to ship", async () => {
    const shop = await withRelay(openPickup());
    const { order: relay } = await shop.ship();
    const { order: home } = await shop.ship(delivery);
    const { order: pickup } = await shop.ship(
      await pickupAt(shop.customer, shop.near),
    );
    for (const order of [relay, home, pickup]) {
      // biome-ignore lint/performance/noAwaitInLoops: one shop
      const { error } = await advance(order, parcelAt(order, shop.near).id, {
        status: "PREPARED",
      });
      expect(error).toBeNull();
    }
    const idsOf = async (sent: OrderModel.DeliveryMethod[]) => {
      const { data } = await orders.get({
        query: { storeId: shop.store.id, delivery: sent },
      });
      return data?.map(({ id }) => id);
    };
    expect(await idsOf(["RELAY"])).toEqual([relay.id]);
    expect(await idsOf(["HOME", "RELAY"])).toEqual([home.id, relay.id]);
    const { data: facets } = await orders.facets.get({
      query: { storeId: shop.store.id },
    });
    expect(facets).toMatchObject({
      toShip: 2,
      toPickUp: 1,
      prepared: { HOME: 1, PICKUP: 1, RELAY: 1 },
    });
    const { data: none } = await orders.facets.get({
      query: { storeId: shop.store.id, delivery: ["PICKUP"] },
    });
    expect(none?.prepared).toEqual({ HOME: 0, PICKUP: 1, RELAY: 0 });
  });
});

describe.concurrent("Relay price of a store", () => {
  test("is set for France alone, kept when omitted and removed with null", async () => {
    const { store } = await openShop();
    const abroad = await stores({ storeId: store.id }).patch(
      {
        shipping: {
          create: [
            { country: "BE", amount: 900, maxDays: 5, relayAmount: 390 },
          ],
        },
      },
      { headers: { "x-version": store.version } },
    );
    expect(abroad.error?.status).toBe(422);

    expect((await priceRelay(store.id, 390))?.shipping).toEqual([
      { country: "FR", amount: 500, maxDays: 5, relayAmount: 390 },
    ]);
    const { data: before } = await stores({ storeId: store.id }).get();
    expectDefined(before);
    const kept = await stores({ storeId: store.id }).patch(
      { shipping: { update: [{ country: "FR", amount: 450, maxDays: 5 }] } },
      { headers: { "x-version": before.version } },
    );
    expect(kept.data?.shipping).toEqual([
      { country: "FR", amount: 450, maxDays: 5, relayAmount: 390 },
    ]);
    expect((await priceRelay(store.id, null))?.shipping).toEqual([
      { country: "FR", amount: 500, maxDays: 5, relayAmount: null },
    ]);
  });
});
