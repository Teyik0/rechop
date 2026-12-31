import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { ordersRouter } from "@rechop/server/modules/orders";
import type * as OrderModel from "@rechop/server/modules/orders/model";

import { inventoryTable, orderTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import { sentEmails } from "../utils/auth-services";
import {
  createLinkedVariant,
  createSession,
  createTestOrder,
  delivery,
  expectDefined,
  expectNoDrift,
  LOCALE,
  mockStripe,
  mockUtapi,
  newBuyer,
  race,
} from "../utils/helper";
import type { Order } from "../utils/parcels";
import {
  advance,
  inventories,
  levelsOf,
  locations,
  newLocation,
  openShop,
  orders,
  parcelAt,
  postPack,
  products,
  send,
  SHIPPED,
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

const move = (
  { id }: { id: string },
  fulfillmentId: string,
  body: OrderModel.moveBody,
) => orders({ id }).fulfillments({ fulfillmentId }).move.post(body);

const read = async ({ id }: { id: string }) => {
  const { data } = await orders({ id }).get();
  expectDefined(data);
  return data;
};

const refund = ({ id }: { id: string }) =>
  orders({ id }).status.patch({ status: "REFUNDED" });

const heldIn = (order: Order | null) =>
  Object.fromEntries(
    (order?.fulfillments ?? []).map(({ items, location, status }) => [
      `${location?.name.split(" ")[0]} ${status}`,
      items.map(({ quantity }) => quantity).toSorted(),
    ]),
  );

const steps = ["PENDING", "PREPARED", "SHIPPED", "DELIVERED"] as const;

const bring = async (
  order: { id: string },
  fulfillmentId: string,
  to: (typeof steps)[number],
) => {
  for (const status of steps.slice(1, steps.indexOf(to) + 1)) {
    // biome-ignore lint/performance/noAwaitInLoops: a parcel takes its steps one after the other
    const { error } = await advance(
      order,
      fulfillmentId,
      status === "SHIPPED"
        ? SHIPPED
        : ({ status } as OrderModel.fulfillmentStep),
    );
    expect(error).toBeNull();
  }
};

describe.concurrent("Moving a parcel to another location", () => {
  test("moves the whole parcel with its reservation, even outside the store's pool, and empties the old location", async () => {
    const [shop, away] = await Promise.all([
      openShop(),
      newLocation("Ailleurs"),
    ]);
    const pepper = await shop.stockAt({ near: 2 });
    await send(pepper, away, 2);
    const order = await shop.place([{ variantId: pepper.id, quantity: 2 }]);
    const parcel = parcelAt(order, shop.near);

    const { data: moved, error } = await move(order, parcel.id, {
      locationId: away.id,
    });
    expect(error).toBeNull();
    expect(moved).toEqual({
      ...order,
      fulfillments: [
        {
          ...parcel,
          id: expect.any(String),
          location: { id: away.id, name: away.name },
          createdAt: expect.any(Date),
          updatedAt: expect.any(Date),
        },
      ],
    });
    expect(await read(order)).toEqual(moved as Order);
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 2, reserved: 0 },
      [away.id]: { onHand: 2, reserved: 2 },
    });
    const again = await shop.place([{ variantId: pepper.id, quantity: 2 }]);
    expect(heldIn(again)).toEqual({ "Proche PENDING": [2] });
    await expectNoDrift(testDb);

    const arrived = parcelAt(moved, away);
    await bring(order, arrived.id, "SHIPPED");
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [away.id]: { onHand: 0, reserved: 0 },
    });
    expect(
      (await locations({ locationId: away.id }).delete()).error,
    ).toMatchObject({ value: { code: "LOCATION_IN_USE" } });
  });

  test("a screen still showing the parcel at its old location cannot mark it ready", async () => {
    const { far, near, order, pepper, nearParcel } = await splitOrder();
    await send(pepper, far, 2);
    const { error } = await move(order, nearParcel.id, { locationId: far.id });
    expect(error).toBeNull();
    const late = await Promise.all([
      advance(order, nearParcel.id, { status: "PREPARED" }),
      move(order, nearParcel.id, { locationId: far.id }),
    ]);
    for (const refused of late) {
      expect(refused.error).toMatchObject({
        status: 404,
        value: { code: "FULFILLMENT_NOT_FOUND" },
      });
    }
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [near.id]: { onHand: 3, reserved: 0 },
      [far.id]: { onHand: 2, reserved: 2 },
    });
  });

  test("refuses a location short of stock, lists all it misses, and writes nothing", async () => {
    const shop = await openShop();
    const [pepper, salt, cumin] = await Promise.all([
      shop.stockAt({ near: 4, far: 1 }),
      shop.stockAt({ near: 4 }),
      shop.stockAt({ near: 4, far: 1 }),
    ]);
    const order = await shop.place([
      { variantId: pepper.id, quantity: 3 },
      { variantId: salt.id, quantity: 2 },
      { variantId: cumin.id, quantity: 1 },
    ]);
    const parcel = parcelAt(order, shop.near);
    const { data, error } = await move(order, parcel.id, {
      locationId: shop.far.id,
    });
    expect(data).toBeNull();
    expect(error).toMatchObject({
      status: 409,
      value: { code: "LOCATION_LACKS_STOCK" },
    });
    const missing =
      error && "missing" in error.value ? error.value.missing : [];
    expect(missing.toSorted((a, b) => b.needed - a.needed)).toMatchObject([
      {
        inventoryId: pepper.inventoryId,
        dimension: "COUNT",
        name: expect.any(String),
        needed: 3,
        available: 1,
      },
      { inventoryId: salt.inventoryId, needed: 2, available: 0 },
    ]);
    expect(await read(order)).toEqual(order);
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 4, reserved: 3 },
      [shop.far.id]: { onHand: 1, reserved: 0 },
    });

    const held = parcel.items.find(
      ({ orderItemId }) =>
        orderItemId ===
        order.items.find(({ variantId }) => variantId === cumin.id)?.id,
    );
    expectDefined(held);
    const part = await move(order, parcel.id, {
      locationId: shop.far.id,
      items: [held.orderItemId],
    });
    expect(part.error).toBeNull();
    expect(heldIn(part.data)).toEqual({
      "Proche PENDING": [2, 3],
      "Loin PENDING": [1],
    });
    expect(
      (await advance(order, parcel.id, { status: "PREPARED" })).error,
    ).toMatchObject({ status: 404, value: { code: "FULFILLMENT_NOT_FOUND" } });
    expect(await levelsOf(cumin.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 4, reserved: 0 },
      [shop.far.id]: { onHand: 1, reserved: 1 },
    });
    await expectNoDrift(testDb);
  });

  test("merges into the parcel the new location is already preparing, a line cut in two made whole", async () => {
    const shop = await openShop();
    const pepper = await shop.stockAt({ near: 2, far: 1 });
    const order = await shop.place([{ variantId: pepper.id, quantity: 3 }]);
    expect(heldIn(order)).toEqual({
      "Proche PENDING": [2],
      "Loin PENDING": [1],
    });
    await send(pepper, shop.far, 2);
    const farParcel = parcelAt(order, shop.far);
    const { data: merged, error } = await move(
      order,
      parcelAt(order, shop.near).id,
      { locationId: shop.far.id },
    );
    expect(error).toBeNull();
    expect(heldIn(merged)).toEqual({ "Loin PENDING": [3] });
    expect(merged?.fulfillments).toHaveLength(1);
    expect(
      (await advance(order, farParcel.id, { status: "PREPARED" })).error,
    ).toMatchObject({ status: 404, value: { code: "FULFILLMENT_NOT_FOUND" } });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 2, reserved: 0 },
      [shop.far.id]: { onHand: 3, reserved: 3 },
    });
    await bring(order, parcelAt(merged, shop.far).id, "PREPARED");
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.far.id]: { onHand: 0, reserved: 0 },
    });
    await expectNoDrift(testDb);
  });

  test("a ready parcel goes back on its shelf and is to prepare again at the new location", async () => {
    const { far, near, order, pepper, nearParcel } = await splitOrder();
    await Promise.all([
      send(pepper, far, 2),
      bring(order, nearParcel.id, "PREPARED"),
    ]);
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [near.id]: { onHand: 1, reserved: 0 },
    });
    const { data: moved, error } = await move(order, nearParcel.id, {
      locationId: far.id,
    });
    expect(error).toBeNull();
    expect(moved?.shipping).toBe("PENDING");
    expect(moved?.fulfillments).toMatchObject([
      { status: "PENDING", preparedAt: null, location: { id: far.id } },
    ]);
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [near.id]: { onHand: 3, reserved: 0 },
      [far.id]: { onHand: 2, reserved: 2 },
    });
    await expectNoDrift(testDb);
  });

  test("some lines of a ready parcel leave it, and the rest stays ready", async () => {
    const shop = await openShop();
    const [pepper, salt] = await Promise.all([
      shop.stockAt({ near: 3 }),
      shop.stockAt({ near: 3, far: 1 }),
    ]);
    const order = await shop.place([
      { variantId: pepper.id, quantity: 2 },
      { variantId: salt.id, quantity: 1 },
    ]);
    const parcel = parcelAt(order, shop.near);
    await bring(order, parcel.id, "PREPARED");
    const line = order.items.find(({ variantId }) => variantId === salt.id);
    expectDefined(line);
    const { data: moved, error } = await move(order, parcel.id, {
      locationId: shop.far.id,
      items: [line.id],
    });
    expect(error).toBeNull();
    expect(heldIn(moved)).toEqual({
      "Proche PREPARED": [2],
      "Loin PENDING": [1],
    });
    const rest = parcelAt(moved, shop.near);
    expect(rest.id).not.toBe(parcel.id);
    expect(rest.preparedAt).toBeInstanceOf(Date);
    expect(await levelsOf(salt.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 3, reserved: 0 },
      [shop.far.id]: { onHand: 1, reserved: 1 },
    });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 1, reserved: 0 },
    });
    await expectNoDrift(testDb);
  });

  test("a pack moves as one item, and its items one by one once it is split", async () => {
    const shop = await openShop();
    const [pepper, salt] = await Promise.all([
      shop.stockAt({ near: 2 }),
      shop.stockAt({ near: 1 }),
    ]);
    const variant = await postPack([
      { quantity: 2, options: [{ variantId: pepper.id }] },
      { quantity: 1, options: [{ variantId: salt.id }] },
    ]);
    const order = await shop.place([{ variantId: variant.id, quantity: 1 }]);
    const [pack] = order.items;
    expectDefined(pack);
    const parcel = parcelAt(order, shop.near);
    expect(parcel.items).toMatchObject([{ orderItemId: pack.id }]);
    const saltLine = pack.children.find(
      ({ variantId }) => variantId === salt.id,
    );
    expectDefined(saltLine);
    await send(salt, shop.far, 1);
    const inside = await move(order, parcel.id, {
      locationId: shop.far.id,
      items: [saltLine.id],
    });
    expect(inside.error).toMatchObject({
      status: 422,
      value: {
        code: "ORDER_ITEM_NOT_FOUND",
        field: "items",
        ids: [saltLine.id],
      },
    });
    const short = await move(order, parcel.id, {
      locationId: shop.far.id,
      items: [pack.id],
    });
    expect(short.error).toMatchObject({
      status: 409,
      value: {
        missing: [{ inventoryId: pepper.inventoryId, needed: 2, available: 0 }],
      },
    });
    await send(pepper, shop.far, 2);
    const moved = await move(order, parcel.id, {
      locationId: shop.far.id,
      items: [pack.id],
    });
    expect(moved.error).toBeNull();
    expect(moved.data?.fulfillments).toMatchObject([
      {
        location: { id: shop.far.id },
        items: [{ orderItemId: pack.id, quantity: 1 }],
      },
    ]);
    await expectNoDrift(testDb);
  });

  test("the parts of a pack split between two locations are brought together", async () => {
    const shop = await openShop();
    const [pepper, salt] = await Promise.all([
      shop.stockAt({ near: 2 }),
      shop.stockAt({ far: 1 }),
    ]);
    const variant = await postPack([
      { quantity: 2, options: [{ variantId: pepper.id }] },
      { quantity: 1, options: [{ variantId: salt.id }] },
    ]);
    const order = await shop.place([{ variantId: variant.id, quantity: 1 }]);
    const [pack] = order.items;
    expectDefined(pack);
    expect(order.fulfillments).toHaveLength(2);
    const { id, items } = parcelAt(order, shop.far);
    expect(items.map(({ orderItemId }) => orderItemId)).not.toContain(pack.id);
    await send(salt, shop.near, 1);
    const { data: whole, error } = await move(order, id, {
      locationId: shop.near.id,
      items: items.map(({ orderItemId }) => orderItemId),
    });
    expect(error).toBeNull();
    expect(whole?.fulfillments).toMatchObject([
      {
        location: { id: shop.near.id },
        items: [{ orderItemId: pack.id, quantity: 1 }],
      },
    ]);
    await expectNoDrift(testDb);
  });

  test("packs assembled ahead move with the pack's own stock, apart from the items of the others", async () => {
    const shop = await openShop();
    const [pepper, salt] = await Promise.all([
      shop.stockAt({ near: 4 }),
      shop.stockAt({ near: 1, far: 1 }),
    ]);
    const variant = await postPack([
      { quantity: 1, options: [{ variantId: pepper.id }] },
      { quantity: 1, options: [{ variantId: salt.id }] },
    ]);
    const built = await inventories
      .assembly({ variantId: variant.id })
      .post({ quantity: 1, locationId: shop.near.id });
    expect(built.error).toBeNull();
    const readyStockId = built.data?.id;
    expectDefined(readyStockId);
    const order = await shop.place([{ variantId: variant.id, quantity: 2 }]);
    const [pack] = order.items;
    expectDefined(pack);
    const parcel = parcelAt(order, shop.near);
    const listed = parcel.items.map(({ orderItemId }) => orderItemId);
    const pepperLine = pack.children.find(
      ({ variantId }) => variantId === pepper.id,
    );
    expectDefined(pepperLine);
    expect(listed.toSorted()).toEqual([pack.id, pepperLine.id].toSorted());

    const away = await newLocation("Ailleurs");
    const short = await move(order, parcel.id, {
      locationId: away.id,
      items: [pack.id],
    });
    expect(short.error).toMatchObject({
      value: {
        missing: [{ inventoryId: readyStockId, needed: 1, available: 0 }],
      },
    });
    await send(pepper, shop.far, 1);
    const { data: moved, error } = await move(order, parcel.id, {
      locationId: shop.far.id,
      items: [pepperLine.id],
    });
    expect(error).toBeNull();
    expect(parcelAt(moved, shop.near).items).toMatchObject([
      { orderItemId: pack.id, quantity: 1 },
    ]);
    expect(parcelAt(moved, shop.far).items).toMatchObject([
      { orderItemId: pack.id, quantity: 1 },
    ]);
    expect(await levelsOf(readyStockId)).toMatchObject({
      [shop.near.id]: { onHand: 1, reserved: 1 },
    });
    await expectNoDrift(testDb);
  });

  test("an item without a stock moves anywhere, alone or with the others", async () => {
    const [shop, away] = await Promise.all([
      openShop(),
      newLocation("Ailleurs"),
    ]);
    const [pepper, card] = await Promise.all([
      shop.stockAt({ near: 2 }),
      createLinkedVariant(testDb, []),
    ]);
    const order = await shop.place([
      { variantId: pepper.id, quantity: 1 },
      { variantId: card.id, quantity: 4 },
    ]);
    const line = order.items.find(({ variantId }) => variantId === card.id);
    expectDefined(line);
    const { data: moved, error } = await move(
      order,
      parcelAt(order, shop.near).id,
      { locationId: away.id, items: [line.id] },
    );
    expect(error).toBeNull();
    expect(heldIn(moved)).toEqual({
      "Proche PENDING": [1],
      "Ailleurs PENDING": [4],
    });
    const back = await move(order, parcelAt(moved, away).id, {
      locationId: shop.near.id,
    });
    expect(heldIn(back.data)).toEqual({ "Proche PENDING": [1, 4] });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 2, reserved: 1 },
    });
    expect(
      (await locations({ locationId: away.id }).delete()).error,
    ).toBeNull();
    await expectNoDrift(testDb);
  });

  test("a moved parcel is refunded and cancelled where it is now", async () => {
    const { far, near, order, pepper, nearParcel } = await splitOrder();
    const away = await newLocation("Ailleurs");
    await send(pepper, away, 2);
    const { data } = await move(order, nearParcel.id, { locationId: away.id });
    await bring(order, parcelAt(data, away).id, "PREPARED");
    expect((await refund(order)).error).toBeNull();
    expect(heldIn(await read(order))).toEqual({
      "Ailleurs CANCELLED": [2],
      "Loin CANCELLED": [1],
    });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [near.id]: { onHand: 3, reserved: 0 },
      [away.id]: { onHand: 2, reserved: 0 },
    });
    expect(far.id).not.toBe(away.id);
    await expectNoDrift(testDb);
  });

  test("a stock deleted since it shipped stays in its parcel while the rest of the order moves", async () => {
    const { far, near, order, pepper, salt, nearParcel, farParcel } =
      await splitOrder();
    await send(salt, near, 1);
    await bring(order, nearParcel.id, "SHIPPED");
    expect(
      (await products({ id: pepper.productId }).delete()).error,
    ).toBeNull();
    const gone = await move(order, nearParcel.id, { locationId: far.id });
    expect(gone.error).toMatchObject({
      status: 409,
      value: { code: "FULFILLMENT_NOT_MOVABLE" },
    });
    const { data: moved, error } = await move(order, farParcel.id, {
      locationId: near.id,
    });
    expect(error).toBeNull();
    expect(heldIn(moved)).toEqual({
      "Proche SHIPPED": [2],
      "Proche PENDING": [1],
    });
    await expectNoDrift(testDb);
  });

  test.each(["SHIPPED", "DELIVERED"] as const)(
    "refuses to move a %s parcel",
    async (reached) => {
      const { far, order, nearParcel } = await splitOrder();
      await bring(order, nearParcel.id, reached);
      const { error } = await move(order, nearParcel.id, {
        locationId: far.id,
      });
      expect(error).toMatchObject({
        status: 409,
        value: { code: "FULFILLMENT_NOT_MOVABLE" },
      });
    },
  );

  test("refuses a closed or unpaid order, the location it is at, an unknown one and what the parcel does not hold", async () => {
    const { far, near, order, nearParcel, farParcel, place, pepper } =
      await splitOrder();
    const other = await newLocation("Ailleurs");
    const unpaid = await place([{ variantId: pepper.id, quantity: 1 }], false);
    const foreign = await createTestOrder(testDb, newBuyer(), "PAID");
    const id = Bun.randomUUIDv7();
    const [farItem] = farParcel.items;
    expectDefined(farItem);
    const to = { locationId: far.id };
    const refused = await Promise.all([
      move({ id }, nearParcel.id, to),
      move(order, id, to),
      move(order, foreign.fulfillmentId, to),
      move(unpaid, parcelAt(unpaid, near).id, to),
      move(order, nearParcel.id, { locationId: near.id }),
      move(order, nearParcel.id, { locationId: id }),
      move(order, nearParcel.id, { ...to, items: [farItem.orderItemId, id] }),
      move(order, nearParcel.id, { ...to, items: [] }),
      move(order, nearParcel.id, { ...to, items: [id, id] }),
      move(order, nearParcel.id, { locationId: far.id.toUpperCase() }),
      move(order, nearParcel.id, {} as never),
      move(order, nearParcel.id, { ...to, quantity: 1 } as never),
    ]);
    expect(refused.map(({ error }) => error)).toMatchObject([
      { status: 404, value: { code: "ORDER_NOT_FOUND" } },
      { status: 404, value: { code: "FULFILLMENT_NOT_FOUND" } },
      { status: 404, value: { code: "FULFILLMENT_NOT_FOUND" } },
      { status: 409, value: { code: "ORDER_NOT_PAID" } },
      { status: 409, value: { code: "FULFILLMENT_ALREADY_THERE" } },
      {
        status: 422,
        value: { code: "LOCATION_NOT_FOUND", field: "locationId", ids: [id] },
      },
      {
        status: 422,
        value: {
          code: "ORDER_ITEM_NOT_FOUND",
          ids: [farItem.orderItemId, id],
        },
      },
      { status: 422 },
      { status: 422 },
      { status: 422, value: { property: "/locationId" } },
      { status: 422 },
      { status: 422 },
    ]);
    expect(await read(order)).toEqual(order);
    await refund(order);
    const closed = await move(order, nearParcel.id, { locationId: other.id });
    expect(closed.error).toMatchObject({
      status: 409,
      value: { code: "ORDER_NOT_PAID" },
    });
  });

  test("keeps the move to the members, each merchant to its own orders and locations", async () => {
    const { far, order, nearParcel } = await splitOrder();
    const [customer, other] = await Promise.all([
      createSession(testDb, "customer"),
      createSession(testDb, "member", { organization: "own" }),
    ]);
    const tryMove = ({ cookie }: { cookie: string }) =>
      treaty(ordersRouter, { headers: { cookie } })
        .orders({ id: order.id })
        .fulfillments({ fulfillmentId: nearParcel.id })
        .move.post({ locationId: far.id });
    expect((await tryMove(customer)).status).toBe(403);
    expect((await tryMove(other)).error).toMatchObject({
      status: 404,
      value: { code: "ORDER_NOT_FOUND" },
    });
    const { locationRouter } = await import("@rechop/server/modules/locations");
    const { data: theirs } = await treaty(locationRouter, {
      headers: { cookie: other.cookie },
    }).locations.get();
    const [foreign] = theirs ?? [];
    expectDefined(foreign);
    expect(
      (await move(order, nearParcel.id, { locationId: foreign.id })).error,
    ).toMatchObject({ status: 422, value: { code: "LOCATION_NOT_FOUND" } });
    expect(await read(order)).toEqual(order);
  });

  test("a location with two parcels of one order lists and counts it at both steps", async () => {
    const { far, near, order, store, salt, nearParcel, farParcel } =
      await splitOrder();
    await Promise.all([
      send(salt, near, 1),
      bring(order, nearParcel.id, "PREPARED"),
    ]);
    const { data } = await move(order, farParcel.id, { locationId: near.id });
    expect(heldIn(data)).toEqual({
      "Proche PREPARED": [2],
      "Proche PENDING": [1],
    });
    const listed = async (query: OrderModel.getQuery) =>
      (await orders.get({ query })).data?.length;
    const at = { locationId: near.id };
    expect(
      await Promise.all([
        listed({ ...at, shipping: ["PENDING"] }),
        listed({ ...at, shipping: ["PREPARED"] }),
        listed({ ...at, shipping: ["PENDING", "PREPARED"] }),
        listed({ ...at, shipping: ["SHIPPED"] }),
        listed({
          ...at,
          inventoryId: salt.inventoryId,
          shipping: ["PREPARED"],
        }),
        listed({ locationId: far.id }),
        listed({ storeId: store.id, shipping: ["PENDING"] }),
        listed({ storeId: store.id, shipping: ["PREPARED"] }),
      ]),
    ).toEqual([1, 1, 1, 0, 0, 0, 1, 0]);
    const facets = async (query: OrderModel.facetsQuery) =>
      (await orders.facets.get({ query })).data;
    expect(await facets(at)).toMatchObject({
      status: { PAID: 1 },
      shipping: { PENDING: 1, PREPARED: 1, SHIPPED: 0, DELIVERED: 0 },
      toPrepare: 1,
      toShip: 1,
      oldestToPrepare: order.paidAt,
    });
    expect(await facets({ ...at, shipping: ["PREPARED"] })).toMatchObject({
      status: { PAID: 1 },
    });
    expect(await facets({ storeId: store.id })).toMatchObject({
      shipping: { PENDING: 1, PREPARED: 0 },
      toPrepare: 1,
      toShip: 0,
    });
  });

  test("the number a customer was emailed never changes, whatever moves afterwards", async () => {
    const shop = await openShop();
    const away = await newLocation("Ailleurs");
    const [pepper, salt, cumin] = await Promise.all([
      shop.stockAt({ near: 3 }),
      shop.stockAt({ near: 3 }),
      shop.stockAt({ far: 3 }),
    ]);
    await Promise.all([send(salt, away, 1), send(pepper, away, 1)]);
    const order = await shop.place([
      { variantId: pepper.id, quantity: 1 },
      { variantId: salt.id, quantity: 1 },
      { variantId: cumin.id, quantity: 1 },
    ]);
    const [, second] = order.fulfillments;
    const farParcel = parcelAt(order, shop.far);
    expect(second?.id).toBe(farParcel.id);
    await bring(order, farParcel.id, "SHIPPED");
    const subjects = () =>
      sentEmails
        .filter(
          ({ subject, to }) =>
            to.includes(order.customer.email) &&
            subject.includes(`#${order.number}`),
        )
        .map(({ subject }) => subject);
    const { name } = shop.store;
    expect(subjects()).toEqual([
      `${name} - Commande #${order.number} confirmée`,
      `${name} - Votre commande #${order.number} : colis 1 sur 2 expédié`,
    ]);

    const line = order.items.find(({ variantId }) => variantId === salt.id);
    expectDefined(line);
    const nearParcel = parcelAt(order, shop.near);
    const split = await move(order, nearParcel.id, {
      locationId: away.id,
      items: [line.id],
    });
    expect(split.data?.fulfillments.map(({ id }) => id)).toEqual([
      farParcel.id,
      parcelAt(split.data, shop.near).id,
      parcelAt(split.data, away).id,
    ]);
    const { data: own } = await shop.customer.orders.get();
    expect(own?.map(({ id }) => id)).toEqual([order.id]);
    expect(own?.[0]?.fulfillments.map(({ status }) => status)).toEqual([
      "SHIPPED",
      "PENDING",
      "PENDING",
    ]);
    await bring(order, parcelAt(split.data, away).id, "SHIPPED");
    const { data: last } = await move(
      order,
      parcelAt(split.data, shop.near).id,
      { locationId: away.id },
    );
    expect(last?.fulfillments.slice(0, 2).map(({ id }) => id)).toEqual([
      farParcel.id,
      parcelAt(split.data, away).id,
    ]);
    const third = last?.fulfillments.at(2);
    expectDefined(third);
    await bring(order, third.id, "SHIPPED");
    expect(subjects()).toEqual([
      `${name} - Commande #${order.number} confirmée`,
      `${name} - Votre commande #${order.number} : colis 1 sur 2 expédié`,
      `${name} - Votre commande #${order.number} : colis 2 sur 3 expédié`,
      `${name} - Votre commande #${order.number} : colis 3 sur 3 expédié`,
    ]);
  });

  test("two parcels shipped at once are two numbers, the ones the order keeps", async () => {
    const { order, nearParcel, farParcel, store } = await splitOrder();
    await Promise.all([
      bring(order, nearParcel.id, "PREPARED"),
      bring(order, farParcel.id, "PREPARED"),
    ]);
    const shipped = await Promise.all(
      [nearParcel, farParcel].map(({ id }) =>
        advance(order, id, { status: "SHIPPED", trackingNumber: `T-${id}` }),
      ),
    );
    expect(shipped.map(({ error }) => error)).toEqual([null, null]);
    const kept = await read(order);
    for (const [index, { id }] of kept.fulfillments.entries()) {
      const sent = sentEmails.filter(({ html }) => html.includes(`T-${id}`));
      expect(sent.map(({ subject }) => subject)).toEqual([
        `${store.name} - Votre commande #${order.number} : colis ${index + 1} sur 2 expédié`,
      ]);
    }
  });

  test("a parcel marked as delivered while it ships is never delivered before it left", async () => {
    const { order, nearParcel } = await splitOrder();
    await bring(order, nearParcel.id, "PREPARED");
    const deliver = () =>
      advance(order, nearParcel.id, { status: "DELIVERED" });
    const [shipped, delivered] = await race(
      testDb,
      orderTable,
      order.id,
      () => advance(order, nearParcel.id, SHIPPED),
      deliver,
    );
    expect(shipped.error).toBeNull();
    const { data } = delivered.error ? await deliver() : delivered;
    const parcel = data?.fulfillments.find(({ id }) => id === nearParcel.id);
    expectDefined(parcel?.shippedAt);
    expectDefined(parcel.deliveredAt);
    expect(parcel.deliveredAt.getTime()).toBeGreaterThanOrEqual(
      parcel.shippedAt.getTime(),
    );
  });

  test("two parcels moved at once to the last stock of a location: one gets it", async () => {
    const shop = await openShop();
    const away = await newLocation("Ailleurs");
    const pepper = await shop.stockAt({ near: 2 });
    await send(pepper, away, 1);
    const [first, second] = [
      await shop.place([{ variantId: pepper.id, quantity: 1 }]),
      await shop.place([{ variantId: pepper.id, quantity: 1 }]),
    ];
    const results = await race(
      testDb,
      inventoryTable,
      pepper.inventoryId,
      () => move(first, parcelAt(first, shop.near).id, { locationId: away.id }),
      () =>
        move(second, parcelAt(second, shop.near).id, { locationId: away.id }),
    );
    expect(results.map(({ status }) => status).toSorted()).toEqual([200, 409]);
    expect(results.find(({ error }) => error)?.error).toMatchObject({
      value: {
        code: "LOCATION_LACKS_STOCK",
        missing: [{ needed: 1, available: 0 }],
      },
    });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 2, reserved: 1 },
      [away.id]: { onHand: 1, reserved: 1 },
    });
    await expectNoDrift(testDb);
  });

  test("a parcel moved during a checkout never sells the same stock twice", async () => {
    const shop = await openShop();
    const away = await newLocation("Ailleurs");
    const pepper = await shop.stockAt({ near: 1 });
    await send(pepper, away, 1);
    const order = await shop.place([{ variantId: pepper.id, quantity: 1 }]);
    const out = await move(order, parcelAt(order, shop.near).id, {
      locationId: away.id,
    });
    const parcel = parcelAt(out.data, away);
    const [back, bought] = await race(
      testDb,
      inventoryTable,
      pepper.inventoryId,
      () => move(order, parcel.id, { locationId: shop.near.id }),
      () =>
        shop.customer.order({
          items: [{ variantId: pepper.id, quantity: 1 }],
          delivery,
          locale: LOCALE,
        }),
    );
    expect([back.status, bought.status].toSorted()).toEqual(
      back.error ? [201, 409] : [200, 409],
    );
    expect((back.error ?? bought.error)?.value).toMatchObject({
      code: back.error ? "LOCATION_LACKS_STOCK" : "INSUFFICIENT_STOCK",
    });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [shop.near.id]: { onHand: 1, reserved: 1 },
      [away.id]: { onHand: 1, reserved: back.error ? 1 : 0 },
    });
    await expectNoDrift(testDb);
  });

  test("a parcel moved while its order is refunded gives its stock back once", async () => {
    const { far, near, order, pepper, nearParcel } = await splitOrder();
    await send(pepper, far, 2);
    const [moved, refunded] = await race(
      testDb,
      inventoryTable,
      pepper.inventoryId,
      () => move(order, nearParcel.id, { locationId: far.id }),
      () => refund(order),
    );
    expect(refunded.error).toBeNull();
    if (moved.error) {
      expect(moved.error).toMatchObject({
        status: 409,
        value: { code: "ORDER_NOT_PAID" },
      });
    }
    const closed = await read(order);
    expect(closed.status).toBe("REFUNDED");
    expect(new Set(closed.fulfillments.map(({ status }) => status))).toEqual(
      new Set(["CANCELLED"]),
    );
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [near.id]: { onHand: 3, reserved: 0 },
      [far.id]: { onHand: 2, reserved: 0 },
    });
    await expectNoDrift(testDb);
  });

  test("a parcel moved while it is marked ready ends to prepare at the new location", async () => {
    const { far, near, order, pepper, nearParcel } = await splitOrder();
    await send(pepper, far, 2);
    const [moved, prepared] = await race(
      testDb,
      inventoryTable,
      pepper.inventoryId,
      () => move(order, nearParcel.id, { locationId: far.id }),
      () => advance(order, nearParcel.id, { status: "PREPARED" }),
    );
    expect(moved.error).toBeNull();
    if (prepared.error) {
      expect(prepared.error).toMatchObject({
        status: 404,
        value: { code: "FULFILLMENT_NOT_FOUND" },
      });
    }
    expect(heldIn(await read(order))).toEqual({ "Loin PENDING": [1, 2] });
    expect(await levelsOf(pepper.inventoryId)).toMatchObject({
      [near.id]: { onHand: 3, reserved: 0 },
      [far.id]: { onHand: 2, reserved: 2 },
    });
    await expectNoDrift(testDb);
  });

  test("the two parcels of an order move at once to a third location, as one parcel", async () => {
    const { order, pepper, salt, nearParcel, farParcel } = await splitOrder();
    const away = await newLocation("Ailleurs");
    await Promise.all([send(pepper, away, 2), send(salt, away, 1)]);
    const results = await Promise.all(
      [nearParcel, farParcel].map(({ id }) =>
        move(order, id, { locationId: away.id }),
      ),
    );
    expect(results.map(({ status }) => status)).toEqual([200, 200]);
    expect(heldIn(await read(order))).toEqual({ "Ailleurs PENDING": [1, 2] });
    await expectNoDrift(testDb);
  });

  test("reports the lists to refetch only when the parcel moves", async () => {
    const { far, order, pepper, nearParcel } = await splitOrder();
    const to = { locationId: far.id };
    const refused = await move(order, nearParcel.id, to);
    await send(pepper, far, 2);
    const moved = await move(order, nearParcel.id, to);
    const refetched = moved.response.headers.get("x-furin-queries");
    for (const list of [
      "/orders",
      "/orders/facets",
      "/products",
      "/stores/:storeId/products",
      "/inventories/:id/levels",
    ]) {
      expect(refetched).toContain(list);
    }
    expect(refused.status).toBe(409);
    expect(refused.response.headers.get("x-furin-queries")).toBeNull();
  });
});
