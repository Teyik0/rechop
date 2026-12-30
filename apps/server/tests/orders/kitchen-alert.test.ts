import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { deployment } from "@rechop/server/lib/env";
import { cartRouter } from "@rechop/server/modules/carts";
import { sweepOrders } from "@rechop/server/modules/orders/sweep";
import { eq } from "drizzle-orm";

import {
  fulfillmentTable,
  locationTable,
  orderTable,
} from "../../drizzle/schema";
import { testDb } from "../setup";
import { sentEmails, slow, unreachable } from "../utils/auth-services";
import {
  expectDefined,
  expectNoDrift,
  mockStripe,
  mockUtapi,
  payOrder,
  randomLowerString,
  refundEvent,
  sessionEvent,
  sessionOf,
  slugOf,
} from "../utils/helper";
import {
  advance,
  edit,
  openPickup,
  openShop,
  orders,
  parcelAt,
  postPack,
  send,
  splitOrder,
} from "../utils/parcels";

await mockUtapi();

let stripe: Awaited<ReturnType<typeof mockStripe>>;

beforeAll(async () => {
  stripe = await mockStripe();
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
});

const HOUR = 3_600_000;
const ago = (hours: number) => new Date(Date.now() - hours * HOUR);

const alerting = async ({ id }: { id: string }) => {
  const alertEmail = `kitchen-${randomLowerString(10)}@place.example`;
  const { data, error } = await edit(id, { alertEmail });
  expect(error).toBeNull();
  expect(data?.alertEmail).toBe(alertEmail);
  return alertEmail;
};

const sentTo = (email: string) => sentEmails.filter(({ to }) => to === email);

const read = async ({ id }: { id: string }) => {
  const { data } = await orders({ id }).get();
  expectDefined(data);
  return data;
};

const onePepper = async (shop: Awaited<ReturnType<typeof openShop>>) => {
  const pepper = await shop.stockAt({ near: 3 });
  return [{ variantId: pepper.id, quantity: 1 }];
};

const unpaidTwice = async () => {
  const [shop, other] = [await openShop(), await openShop()];
  const email = await alerting(shop.near);
  const { error } = await edit(other.near.id, { alertEmail: email });
  expect(error).toBeNull();
  const place = async (one: typeof shop) =>
    await one.place(await onePepper(one), false);
  return { email, first: await place(shop), second: await place(other) };
};

const moved = async (
  order: { id: string },
  fulfillmentId: string,
  body: Parameters<
    ReturnType<ReturnType<typeof orders>["fulfillments"]>["move"]["post"]
  >[0],
) => {
  const { data, error } = await orders({ id: order.id })
    .fulfillments({ fulfillmentId })
    .move.post(body);
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

describe("A location told of its orders", () => {
  test.serial(
    "gets one email per parcel once paid, whatever comes again",
    async () => {
      const shop = await openShop();
      const [near, far] = [await alerting(shop.near), await alerting(shop.far)];
      const [pepper, salt] = [
        await shop.stockAt({ near: 3 }),
        await shop.stockAt({ far: 3 }),
      ];
      const unpaid = await shop.place(
        [
          { variantId: pepper.id, quantity: 2 },
          { variantId: salt.id, quantity: 1 },
        ],
        false,
      );
      expect([...sentTo(near), ...sentTo(far)]).toEqual([]);
      const query = { locationId: shop.near.id };
      const quiet = await orders.facets.get({ query });
      expect(quiet.data?.lastToPrepare).toBeNull();

      await payOrder(unpaid);
      await payOrder(unpaid);
      await sweepOrders();
      const order = await read(unpaid);
      const [toNear, toFar] = [sentTo(near), sentTo(far)];
      expect(toNear).toMatchObject([
        { key: `${deployment}/order-new/${parcelAt(order, shop.near).id}` },
      ]);
      expect(toFar).toMatchObject([
        { key: `${deployment}/order-new/${parcelAt(order, shop.far).id}` },
      ]);
      const [email] = toNear;
      expect(email?.subject).toContain(`#${order.number}`);
      expect(email?.html).toContain(order.customer.name);
      expect(email?.html).toContain("2 ×");
      expect(email?.html).toContain(
        `/o/${await slugOf(testDb, testDb.shopOrganizationId)}/orders/${order.id}`,
      );
      expect(email?.html).not.toContain(order.customer.email);
      expect(order.fulfillments).toMatchObject([
        { notAlerted: false },
        { notAlerted: false },
      ]);
      const counted = await orders.facets.get({ query });
      expect(counted.data).toMatchObject({
        lastToPrepare: order.paidAt,
        toPrepare: 1,
      });
    },
  );

  test.serial(
    "reads what to cook, for when, down to what a pack holds",
    async () => {
      const shop = await openPickup();
      const email = await alerting(shop.near);
      const naan = await shop.stockAt({ near: 8 });
      const pack = await postPack([
        { quantity: 2, options: [{ variantId: naan.id }] },
      ]);
      const order = await shop.collectPaid([
        { variantId: pack.id, quantity: 2 },
      ]);
      const [sent, ...more] = sentTo(email);
      expect(more).toEqual([]);
      expectDefined(sent);
      const time = order.pickupAt?.toLocaleTimeString("fr-FR", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "Europe/Paris",
      });
      expectDefined(time);
      expect(sent.subject).toContain(time);
      expect(sent.html).toContain(time);
      expect(sent.html).toContain("coffret");
      expect(sent.html).toContain("4 ×");
      const [dish] = order.items[0]?.children ?? [];
      expectDefined(dish);
      expect(sent.html).toContain(dish.productName);
    },
  );

  test.serial(
    "gets it once when the webhook and the page back from Stripe settle together",
    async () => {
      const shop = await openShop();
      const email = await alerting(shop.near);
      const order = await shop.place(await onePepper(shop), false);
      const session = await sessionOf(testDb, order.id);
      stripe.statuses.set(session, "complete");
      stripe.amounts.set(session, order.totalAmount);
      stripe.paymentIntents.set(session, `pi_${order.id}`);
      const mail = Promise.withResolvers<void>();
      slow.set(email, mail.promise);
      const back = treaty(cartRouter)
        .stores({ storeId: shop.store.id })
        .checkout.return.post({ sessionId: session });
      const event = sessionEvent("checkout.session.completed", order);
      expect((await back).data?.status).toBe("PAID");
      mail.resolve();
      slow.delete(email);
      expect((await event).status).toBe(200);
      await payOrder(order);
      expect(sentTo(email)).toHaveLength(1);
    },
  );

  test.serial(
    "answers Stripe 500 while its email is refused, then sends it, by event or at the next start",
    async () => {
      const { email, first, second } = await unpaidTwice();
      unreachable.add(email);
      for (const order of [first, second]) {
        // biome-ignore lint/performance/noAwaitInLoops: one event at a time
        const refused = await sessionEvent("checkout.session.completed", order);
        expect(refused.status).toBe(500);
      }
      expect(await read(first)).toMatchObject({
        notEmailed: false,
        status: "PAID",
      });
      unreachable.delete(email);
      await payOrder(first);
      expect(sentTo(email)).toHaveLength(1);
      await Promise.all([sweepOrders(), sweepOrders()]);
      await sweepOrders();
      expect(sentTo(email)).toHaveLength(2);
      const confirmed = [first, second].map(
        ({ customer, id }) =>
          sentEmails.filter(
            ({ key, to }) =>
              to === customer.email && key?.endsWith(`order-confirmed/${id}`),
          ).length,
      );
      expect(confirmed).toEqual([1, 1]);
    },
  );

  test.serial(
    "nothing is sent nor missing without an address, nor for what was paid before it",
    async () => {
      const shop = await openShop();
      const order = await shop.place(await onePepper(shop));
      const quiet = async () => {
        await testDb.db
          .update(orderTable)
          .set({ paidAt: ago(1) })
          .where(eq(orderTable.id, order.id));
        await testDb.db
          .update(fulfillmentTable)
          .set({ createdAt: ago(1) })
          .where(eq(fulfillmentTable.orderId, order.id));
        expect(await read(order)).toMatchObject({
          fulfillments: [{ notAlerted: false }],
          notEmailed: false,
        });
      };
      await quiet();
      const email = await alerting(shop.near);
      await quiet();
      await payOrder(order);
      await sweepOrders();
      expect((await orders({ id: order.id }).emails.post()).error).toBeNull();
      expect(sentTo(email)).toEqual([]);
    },
  );

  test.serial(
    "gets nothing for an order refunded before its email left, even by hand",
    async () => {
      const { email, first: known, second: unheard } = await unpaidTwice();
      unreachable.add(email);
      for (const order of [known, unheard]) {
        // biome-ignore lint/performance/noAwaitInLoops: one event at a time
        await sessionEvent("checkout.session.completed", order);
      }
      unreachable.delete(email);
      const paid = await read(known);
      expectDefined(paid.stripePaymentIntentId);
      expect(
        (await refundEvent(known, paid.stripePaymentIntentId)).status,
      ).toBe(200);
      const { stripePaymentIntentId } = await read(unheard);
      expectDefined(stripePaymentIntentId);
      stripe.refunds.set(stripePaymentIntentId, [
        { amount: unheard.totalAmount, status: "succeeded" },
      ]);
      await payOrder(known);
      await payOrder(unheard);
      await sweepOrders();
      expect((await read(unheard)).status).toBe("REFUNDED");
      expect(sentTo(email)).toEqual([]);
    },
  );
});

describe("A parcel moved to another location", () => {
  test.serial("tells the new one, and not the old one again", async () => {
    const shop = await openShop();
    const { far, near } = shop;
    const [pepper, cumin] = [
      await shop.stockAt({ far: 2, near: 2 }),
      await shop.stockAt({ far: 2, near: 2 }),
    ];
    const order = await shop.place([
      { variantId: pepper.id, quantity: 1 },
      { variantId: cumin.id, quantity: 1 },
    ]);
    const [old, arrival] = [await alerting(near), await alerting(far)];
    const parcel = parcelAt(order, near);
    const [line] = parcel.items;
    expectDefined(line);

    const partly = await moved(order, parcel.id, {
      locationId: far.id,
      items: [line.orderItemId],
    });
    expect(sentTo(arrival)).toMatchObject([
      { key: `${deployment}/order-new/${parcelAt(partly, far).id}` },
    ]);
    expect(sentTo(old)).toEqual([]);
    const [rung, rings] = [
      await orders.facets.get({ query: { locationId: near.id } }),
      await orders.facets.get({ query: { locationId: far.id } }),
    ];
    expect(rung.data?.lastToPrepare).toEqual(order.paidAt);
    expect(Number(rings.data?.lastToPrepare)).toBeGreaterThan(
      Number(order.paidAt),
    );

    const whole = await moved(order, parcelAt(partly, near).id, {
      locationId: far.id,
    });
    expect(whole.fulfillments).toHaveLength(1);
    expect(sentTo(arrival)).toHaveLength(2);
    expect(sentTo(arrival).at(-1)?.html).toContain("remplace");
    await payOrder(order);
    await sweepOrders();
    expect([sentTo(arrival).length, sentTo(old).length]).toEqual([2, 0]);
  });

  test.serial(
    "reads the refunds first, and rings for no one over every location",
    async () => {
      const { far, order, nearParcel, pepper, store } = await splitOrder();
      const email = await alerting(far);
      await send(pepper, far, 2);
      const query = { storeId: store.id };
      const before = await orders.facets.get({ query });
      expectDefined(order.stripePaymentIntentId);
      stripe.refunds.set(order.stripePaymentIntentId, [
        { amount: order.totalAmount, status: "succeeded" },
      ]);
      const unheard = await orders({ id: order.id })
        .fulfillments({ fulfillmentId: nearParcel.id })
        .move.post({ locationId: far.id });
      expect(unheard.data?.status).toBe("REFUNDED");
      expect(sentTo(email)).toEqual([]);

      const other = await splitOrder();
      await send(other.pepper, other.far, 2);
      const whole = { storeId: other.store.id };
      const [counted] = [await orders.facets.get({ query: whole })];
      await moved(other.order, other.nearParcel.id, {
        locationId: other.far.id,
      });
      const after = await orders.facets.get({ query: whole });
      expect(after.data?.lastToPrepare).toEqual(
        counted?.data?.lastToPrepare ?? null,
      );
      expect(before.data?.lastToPrepare).toEqual(order.paidAt);
    },
  );

  test.serial(
    "says its list replaces the earlier one when items leave while the first email does",
    async () => {
      const shop = await openShop();
      const [pepper, cumin] = [
        await shop.stockAt({ far: 2, near: 2 }),
        await shop.stockAt({ far: 2, near: 2 }),
      ];
      const email = await alerting(shop.near);
      const unpaid = await shop.place(
        [
          { variantId: pepper.id, quantity: 1 },
          { variantId: cumin.id, quantity: 1 },
        ],
        false,
      );
      const mail = Promise.withResolvers<void>();
      slow.set(email, mail.promise);
      const event = sessionEvent("checkout.session.completed", unpaid);
      const paid = async (): Promise<Awaited<ReturnType<typeof read>>> => {
        const order = await read(unpaid);
        return order.status === "PAID" ? order : await paid();
      };
      const order = await paid();
      const parcel = parcelAt(order, shop.near);
      const [line] = parcel.items;
      expectDefined(line);
      const move = moved(order, parcel.id, {
        locationId: shop.far.id,
        items: [line.orderItemId],
      });
      await Bun.sleep(300);
      mail.resolve();
      slow.delete(email);
      await Promise.all([event, move]);
      const sent = sentTo(email);
      expect(sent.length).toBeGreaterThan(0);
      const left = `${deployment}/order-new/${parcelAt(await move, shop.near).id}`;
      for (const { html, key } of sent) {
        expect(html.includes("remplace")).toBe(key === left);
      }
      expect(sent.at(-1)?.key).toBe(left);
    },
  );

  test.serial(
    "flags the parcel when the new location could not be told, until sent again",
    async () => {
      const { far, nearParcel, order, pepper } = await splitOrder();
      const email = await alerting(far);
      await send(pepper, far, 2);
      unreachable.add(email);
      const data = await moved(order, nearParcel.id, { locationId: far.id });
      expect(data.fulfillments).toMatchObject([{ notAlerted: false }]);
      const { id } = parcelAt(data, far);
      await testDb.db
        .update(orderTable)
        .set({ paidAt: ago(40) })
        .where(eq(orderTable.id, order.id));
      await testDb.db
        .update(locationTable)
        .set({ alertsFrom: ago(50) })
        .where(eq(locationTable.id, far.id));
      await testDb.db
        .update(fulfillmentTable)
        .set({ createdAt: ago(30) })
        .where(eq(fulfillmentTable.id, id));
      expect((await read(order)).fulfillments).toMatchObject([
        { notAlerted: true },
      ]);
      const refused = await orders({ id: order.id }).emails.post();
      expect(refused.error).toMatchObject({
        status: 503,
        value: { code: "ORDER_EMAIL_NOT_SENT" },
      });
      unreachable.delete(email);
      await sweepOrders();
      expect(sentTo(email)).toEqual([]);
      for (const _ of [1, 2]) {
        // biome-ignore lint/performance/noAwaitInLoops: the second call follows the first
        const sent = await orders({ id: order.id }).emails.post();
        expect(sent.data?.fulfillments).toMatchObject([{ notAlerted: false }]);
      }
      expect(sentTo(email)).toHaveLength(1);
      expect(
        (await advance(order, id, { status: "PREPARED" })).error,
      ).toBeNull();
    },
  );
});
