import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { ordersRouter } from "@rechop/server/modules/orders";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import type {
  OrderStatus,
  ShippingStatus,
} from "@rechop/server/modules/orders/model";
import { orderService } from "@rechop/server/modules/orders/service";
import { eq } from "drizzle-orm";

import { imageTable, productTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  DOUBTFUL_STREET,
  OUTAGE_STREET,
  UNKNOWN_STREET,
} from "../utils/address-validation";
import {
  createSessionCookie,
  createSharedVariants,
  createTestOrder,
  createTestUser,
  createTestVariant,
  expectDefined,
  expectNoDrift,
  LOCALE,
  mockStripe,
  seenByStaff,
  shippingAddress,
  shopOrigin,
} from "../utils/helper";

const admin = treaty(ordersRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});
const user = treaty(ordersRouter, {
  headers: {
    cookie: await createSessionCookie(testDb, "customer"),
    [PUBLIC_ORIGIN_HEADER]: shopOrigin,
  },
});

describe.concurrent("orders routes", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  test("returns the same order from checkout, getById, list and patch", async () => {
    const variant = await createTestVariant(testDb);
    const { data, status } = await user.orders.checkout.post({
      items: [{ variantId: variant.id, quantity: 1 }],
      shippingAddress,
      locale: LOCALE,
    });
    expect(status).toBe(201);
    expectDefined(data);
    const { order } = data;

    const [byId, list] = await Promise.all([
      user.orders({ id: order.id }).get(),
      user.orders.get({ query: { take: 100 } }),
    ]);
    expect(byId.data).toEqual(order);
    expect(list.data).toContainEqual(order);

    await orderService.handleOrderPaid(
      order.stripeSessionId,
      order.id,
      null,
      order.totalAmount,
    );
    const patched = await admin.orders({ id: order.id }).status.patch({
      status: "FULFILLED",
    });
    expectDefined(patched.data);
    expect(patched.data).toEqual({
      ...seenByStaff(order),
      status: "FULFILLED",
      updatedAt: patched.data.updatedAt,
      paidAt: expect.any(Date),
      fulfilledAt: expect.any(Date),
    });

    const shipped = await admin.orders({ id: order.id }).shipping.patch({
      shippingStatus: "SHIPPED",
      trackingNumber: "6A12345678901",
    });
    expectDefined(shipped.data);
    expect((await admin.orders({ id: order.id }).get()).data).toEqual(
      shipped.data,
    );
  });

  test.each([
    { status: "PAID" },
    { status: "PENDING" },
    { status: "FULFILLED", trackingNumber: "1Z999" },
  ])("refuses an admin setting %o", async (body) => {
    const order = await createTestOrder(testDb, await createTestUser(testDb));
    const { status } = await admin
      .orders({ id: order.id })
      .status.patch(body as never);
    expect(status).toBe(422);
  });

  test.each([
    ["PENDING", "FULFILLED"],
    ["PENDING", "REFUNDED"],
    ["CANCELLED", "FULFILLED"],
    ["FULFILLED", "FULFILLED"],
    ["CANCELLED", "REFUNDED"],
  ] as const)(
    "refuses an admin turning a %s order %s, and writes nothing",
    async (from, to) => {
      const order = await createTestOrder(
        testDb,
        await createTestUser(testDb),
        from,
      );
      const { status, error } = await admin
        .orders({
          id: order.id,
        })
        .status.patch({
          status: to,
        });
      expect(status).toBe(409);
      expect(error?.value).toMatchObject({ code: "INVALID_STATUS_TRANSITION" });
      expect(
        await testDb.db.query.order.findFirst({ where: { id: order.id } }),
      ).toMatchObject({ status: from });
    },
  );

  test("hides the orders of other users, except from admins", async () => {
    const order = await createTestOrder(testDb, await createTestUser(testDb));
    const hidden = await user.orders({ id: order.id }).get();
    expect(hidden.error).toMatchObject({
      status: 404,
      value: { code: "ORDER_NOT_FOUND" },
    });
    const visible = await admin.orders({ id: order.id }).get();
    expect(visible.data).toMatchObject({ id: order.id });
  });

  test("filters and pages the list", async () => {
    const userId = await createTestUser(testDb);
    await Promise.all([
      createTestOrder(testDb, userId, "REFUNDED"),
      createTestOrder(testDb, userId, "REFUNDED"),
      createTestOrder(testDb, userId, "PAID"),
    ]);
    const query = { status: ["REFUNDED" as const], q: userId };
    const [first, second, both, facets] = await Promise.all([
      admin.orders.get({ query: { ...query, take: 1 } }),
      admin.orders.get({ query: { ...query, skip: 1, take: 1 } }),
      admin.orders.get({
        query: { q: userId, status: ["REFUNDED", "PAID"], take: 10 },
      }),
      admin.orders.facets.get({ query: { q: userId } }),
    ]);
    expect(both.data?.map(({ status }) => status).sort()).toEqual([
      "PAID",
      "REFUNDED",
      "REFUNDED",
    ]);
    expect(first.data).toMatchObject([{ status: "REFUNDED" }]);
    expect(second.data).toMatchObject([{ status: "REFUNDED" }]);
    expect(first.data?.[0]?.id).not.toBe(second.data?.[0]?.id);
    expect(facets.data?.status).toMatchObject({ REFUNDED: 2, PAID: 1 });
  });

  test("lists and counts the orders drawing from a stock, whichever variant they bought", async () => {
    const [small, large] = await createSharedVariants(testDb, {
      quantity: 1000,
      usages: [100, 200],
    });
    expectDefined(small);
    expectDefined(large);
    const checkout = async (variantId: string) => {
      const { data } = await user.orders.checkout.post({
        items: [{ variantId, quantity: 1 }],
        shippingAddress,
        locale: LOCALE,
      });
      expectDefined(data);
      return data.order;
    };
    const [first, second] = await Promise.all([
      checkout(small.id),
      checkout(large.id),
      createTestOrder(testDb, await createTestUser(testDb)),
    ]);
    await orderService.handleOrderPaid(
      second.stripeSessionId,
      second.id,
      null,
      second.totalAmount,
    );
    const query = { inventoryId: small.inventoryId };
    const [all, paid, facets] = await Promise.all([
      admin.orders.get({ query: { ...query, take: 10 } }),
      admin.orders.get({ query: { ...query, status: ["PAID"] } }),
      admin.orders.facets.get({ query }),
    ]);
    expect(all.data?.map(({ id }) => id).sort()).toEqual(
      [first.id, second.id].sort(),
    );
    expect(paid.data).toMatchObject([{ id: second.id }]);
    expect(facets.data?.status).toEqual({
      PENDING: 1,
      PAID: 1,
      FULFILLED: 0,
      CANCELLED: 0,
      REFUNDED: 0,
    });
  });

  test("filters the list by user for admins, and keeps customers to their own orders", async () => {
    const userId = await createTestUser(testDb);
    const order = await createTestOrder(testDb, userId);
    const query = { take: 10, userId };
    const [byAdmin, byCustomer, facets] = await Promise.all([
      admin.orders.get({ query }),
      user.orders.get({ query }),
      admin.orders.facets.get({ query: { userId } }),
    ]);
    expect(byAdmin.data).toMatchObject([{ id: order.id }]);
    expect(facets.data?.status).toEqual({
      PENDING: 1,
      PAID: 0,
      FULFILLED: 0,
      CANCELLED: 0,
      REFUNDED: 0,
    });
    expect(byCustomer.data).not.toContainEqual(
      expect.objectContaining({ id: order.id }),
    );
  });

  test("asks for the tracking number of a shipped order", async () => {
    const { error } = await admin
      .orders({ id: Bun.randomUUIDv7() })
      .shipping.patch({ shippingStatus: "SHIPPED" } as never);
    expect(error).toMatchObject({
      status: 422,
      value: {
        detail: "must have required properties trackingNumber",
        property: "/trackingNumber",
      },
    });
  });

  test("returns ORDER_NOT_FOUND for a missing order", async () => {
    const missing = admin.orders({ id: Bun.randomUUIDv7() });
    const results = await Promise.all([
      missing.get(),
      missing.status.patch({ status: "FULFILLED" }),
      missing.status.patch({ status: "CANCELLED" }),
      missing.shipping.patch({ shippingStatus: "DELIVERED" }),
    ]);
    for (const { error } of results) {
      expect(error).toMatchObject({
        status: 404,
        value: { code: "ORDER_NOT_FOUND", detail: "Order not found" },
      });
    }
  });

  test("returns the typed problem for insufficient stock", async () => {
    const variant = await createTestVariant(testDb, { stock: 1 });
    const { error } = await user.orders.checkout.post({
      items: [{ variantId: variant.id, quantity: 2 }],
      shippingAddress,
      locale: LOCALE,
    });
    expect(error).toMatchObject({
      status: 409,
      value: { code: "INSUFFICIENT_STOCK" },
    });
  });

  test("rejects invalid carts", async () => {
    const { id: variantId } = await createTestVariant(testDb);
    const results = await Promise.all(
      [
        [],
        [{ variantId, quantity: 0 }],
        [{ variantId, quantity: 1.5 }],
        [{ variantId: "nope", quantity: 1 }],
        [
          { variantId, quantity: 1 },
          { variantId, quantity: 2 },
        ],
      ].map((items) =>
        user.orders.checkout.post({ items, shippingAddress, locale: LOCALE }),
      ),
    );
    expect(results.map(({ status }) => status)).toEqual([
      422, 422, 422, 422, 422,
    ]);
  });

  test("rejects a shipping address with an empty or oversized line", async () => {
    const items = [
      { variantId: (await createTestVariant(testDb)).id, quantity: 1 },
    ];
    const results = await Promise.all(
      [
        { name: "x".repeat(201) },
        { line1: "" },
        { line2: "x".repeat(201) },
        { postalCode: "7501" },
        { postalCode: "750011" },
        { postalCode: "75O11" },
      ].map((field) =>
        user.orders.checkout.post({
          items,
          shippingAddress: { ...shippingAddress, ...field },
          locale: LOCALE,
        }),
      ),
    );
    expect(results.map(({ status }) => status)).toEqual([
      422, 422, 422, 422, 422, 422,
    ]);
  });

  test("shows each item with the current first image of its product", async () => {
    const order = await createTestOrder(testDb, await createTestUser(testDb));
    const productId = (
      await testDb.db.query.orderItem.findFirst({
        where: { orderId: order.id },
      })
    )?.productId;
    expectDefined(productId);
    const image = (position: number) => {
      const key = `${crypto.randomUUID()}-${position}`;
      return {
        id: Bun.randomUUIDv7(),
        productId,
        position,
        keyThumb: key,
        keyMedium: key,
        keyLarge: key,
        urlThumb: `https://cdn.example.com/${key}-thumb.webp`,
        urlMedium: `https://cdn.example.com/${key}-medium.webp`,
        urlLarge: `https://cdn.example.com/${key}-large.webp`,
      };
    };
    const before = await admin.orders({ id: order.id }).get();
    expect(before.data?.items).toMatchObject([{ productImage: null }]);
    const [second, first] = [image(1), image(0)];
    await testDb.db.insert(imageTable).values([second, first]);
    const after = await admin.orders({ id: order.id }).get();
    expect(after.data?.items).toMatchObject([{ productImage: first.urlThumb }]);
  });

  test("shows the first product image on the Stripe checkout", async () => {
    const variant = await createTestVariant(testDb);
    const image = (position: number) => {
      const key = `${crypto.randomUUID()}-${position}`;
      return {
        id: Bun.randomUUIDv7(),
        productId: variant.productId,
        position,
        keyThumb: key,
        keyMedium: key,
        keyLarge: key,
        urlThumb: `https://cdn.example.com/${key}-thumb.webp`,
        urlMedium: `https://cdn.example.com/${key}-medium.webp`,
        urlLarge: `https://cdn.example.com/${key}-large.webp`,
      };
    };
    const [second, first] = [image(1), image(0)];
    await testDb.db.insert(imageTable).values([second, first]);
    const { error } = await user.orders.checkout.post({
      items: [{ variantId: variant.id, quantity: 1 }],
      shippingAddress,
      locale: LOCALE,
    });
    expect(error).toBeNull();
    expect(stripe.create).toHaveBeenCalledWith(
      expect.objectContaining({
        line_items: expect.arrayContaining([
          expect.objectContaining({
            price_data: expect.objectContaining({
              product_data: expect.objectContaining({
                images: [first.urlMedium],
              }),
            }),
          }),
        ]),
      }),
    );
  });

  test("links each item to the slug of its current product", async () => {
    const order = await createTestOrder(testDb, await createTestUser(testDb));
    const item = await testDb.db.query.orderItem.findFirst({
      where: { orderId: order.id },
    });
    expectDefined(item?.productId);
    const product = await testDb.db.query.productTranslation.findFirst({
      where: { productId: item.productId, locale: LOCALE },
    });
    expectDefined(product);
    const before = await admin.orders({ id: order.id }).get();
    expect(before.data?.items).toMatchObject([{ productSlug: product.slug }]);
    await testDb.db
      .delete(productTable)
      .where(eq(productTable.id, product.productId));
    const after = await admin.orders({ id: order.id }).get();
    expect(after.data?.items).toMatchObject([
      { productId: null, productSlug: null },
    ]);
  });

  test("numbers orders in creation order, without reusing a number", async () => {
    const userId = await createTestUser(testDb);
    const first = await createTestOrder(testDb, userId);
    const second = await createTestOrder(testDb, userId);
    const third = await createTestOrder(testDb, userId);
    expect(first.number).toBeGreaterThanOrEqual(1001);
    expect(second.number).toBeGreaterThan(first.number);
    expect(third.number).toBeGreaterThan(second.number);
  });

  test("ships then delivers a fulfilled order, and dates each step", async () => {
    const order = await createTestOrder(
      testDb,
      await createTestUser(testDb),
      "FULFILLED",
    );
    const shipped = await admin.orders({ id: order.id }).shipping.patch({
      shippingStatus: "SHIPPED",
      trackingNumber: "6A12345678901",
    });
    expect(shipped.data).toMatchObject({
      shippingStatus: "SHIPPED",
      trackingNumber: "6A12345678901",
      shippedAt: expect.any(Date),
      deliveredAt: null,
    });
    const delivered = await admin.orders({ id: order.id }).shipping.patch({
      shippingStatus: "DELIVERED",
    });
    expect(delivered.data).toMatchObject({
      shippingStatus: "DELIVERED",
      trackingNumber: "6A12345678901",
      shippedAt: shipped.data?.shippedAt,
      deliveredAt: expect.any(Date),
    });
  });

  test.each([
    ["PAID", "PENDING", "SHIPPED"],
    ["REFUNDED", "PENDING", "SHIPPED"],
    ["FULFILLED", "SHIPPED", "SHIPPED"],
    ["FULFILLED", "PENDING", "DELIVERED"],
    ["FULFILLED", "DELIVERED", "DELIVERED"],
  ] as const)(
    "refuses shipping a %s order from %s to %s, and writes nothing",
    async (status, shippingStatus, to) => {
      const order = await createTestOrder(
        testDb,
        await createTestUser(testDb),
        status,
        { shippingStatus },
      );
      const { error } = await admin
        .orders({ id: order.id })
        .shipping.patch(
          to === "SHIPPED"
            ? { shippingStatus: to, trackingNumber: "NEW" }
            : { shippingStatus: to },
        );
      expect(error).toMatchObject({
        status: 409,
        value: { code: "INVALID_SHIPPING_TRANSITION" },
      });
      expect(
        await testDb.db.query.order.findFirst({ where: { id: order.id } }),
      ).toMatchObject({
        status,
        shippingStatus,
        trackingNumber: null,
        shippedAt: null,
        deliveredAt: null,
      });
    },
  );

  test("ships an order once under concurrent requests", async () => {
    const order = await createTestOrder(
      testDb,
      await createTestUser(testDb),
      "FULFILLED",
    );
    const results = await Promise.all(
      ["A", "B", "C"].map((trackingNumber) =>
        admin.orders({ id: order.id }).shipping.patch({
          shippingStatus: "SHIPPED",
          trackingNumber,
        }),
      ),
    );
    expect(results.map(({ status }) => status).sort()).toEqual([200, 409, 409]);
    const winner = results.find(({ data }) => data)?.data;
    expect(
      await testDb.db.query.order.findFirst({ where: { id: order.id } }),
    ).toMatchObject({ trackingNumber: winner?.trackingNumber });
  });

  test("rejects shipping bodies that do not match a step", async () => {
    const order = await createTestOrder(
      testDb,
      await createTestUser(testDb),
      "FULFILLED",
    );
    const results = await Promise.all(
      [
        { shippingStatus: "SHIPPED" },
        { shippingStatus: "SHIPPED", trackingNumber: "" },
        { shippingStatus: "DELIVERED", trackingNumber: "X" },
        { shippingStatus: "PENDING" },
      ].map((body) =>
        admin.orders({ id: order.id }).shipping.patch(body as never),
      ),
    );
    expect(results.map(({ status }) => status)).toEqual([422, 422, 422, 422]);
    const withTracking = await admin.orders({ id: order.id }).status.patch({
      status: "REFUNDED",
      trackingNumber: "X",
    } as never);
    expect(withTracking.status).toBe(422);
  });

  test("searches orders by number, customer email or name", async () => {
    const userId = await createTestUser(testDb);
    const [paid, refunded] = await Promise.all([
      createTestOrder(testDb, userId, "PAID"),
      createTestOrder(testDb, userId, "REFUNDED"),
    ]);
    const [byNumber, byEmail, byEmailAndStatus, byName, beyondInt] =
      await Promise.all([
        admin.orders.get({ query: { take: 100, q: `${paid.number}` } }),
        admin.orders.get({
          query: { take: 10, q: userId.slice(0, 13).toUpperCase() },
        }),
        admin.orders.get({
          query: { take: 10, q: userId, status: ["REFUNDED"] },
        }),
        admin.orders.get({ query: { take: 2, q: "test user" } }),
        admin.orders.get({ query: { take: 10, q: "2147483648" } }),
      ]);
    const typed = `${paid.number}`;
    expect(byNumber.data?.map(({ id }) => id)).toContain(paid.id);
    expect(
      byNumber.data?.filter(
        ({ number, user: { email, name } }) =>
          number !== paid.number &&
          !email.includes(typed) &&
          !name.toLowerCase().includes(typed),
      ),
    ).toEqual([]);
    expect(beyondInt.data).toEqual([]);
    expect(byEmail.data?.map(({ id }) => id).sort()).toEqual(
      [paid.id, refunded.id].sort(),
    );
    expect(byEmailAndStatus.data).toMatchObject([{ id: refunded.id }]);
    expect(byName.data).toHaveLength(2);
  });

  test("searches only the orders of the customer", async () => {
    const order = await createTestOrder(testDb, await createTestUser(testDb));
    const { data } = await user.orders.get({
      query: { take: 10, q: `${order.number}` },
    });
    expect(data).toEqual([]);
  });

  test("sums the orders of the search into status counts, revenue and work to do", async () => {
    const userId = await createTestUser(testDb);
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
    const order = (
      status: OrderStatus,
      totalAmount: number,
      days: number,
      shippingStatus: ShippingStatus = "PENDING",
    ) =>
      createTestOrder(testDb, userId, status, {
        totalAmount,
        createdAt: daysAgo(days),
        shippingStatus,
      });
    await Promise.all([
      order("PAID", 1000, 1),
      order("FULFILLED", 3000, 2),
      order("FULFILLED", 2000, 3, "SHIPPED"),
      order("PAID", 4000, 45),
      order("PAID", 500, 70),
      order("REFUNDED", 9999, 1),
      order("CANCELLED", 9999, 1),
      order("PENDING", 9999, 1),
    ]);
    const { data } = await admin.orders.facets.get({ query: { q: userId } });
    expect(data).toMatchObject({
      status: { PENDING: 1, PAID: 3, FULFILLED: 2, CANCELLED: 1, REFUNDED: 1 },
      revenue: [{ currency: "EUR", amount: 6000, orders: 3 }],
      previousRevenue: [{ currency: "EUR", amount: 4000, orders: 1 }],
      paidOrders: 3,
      toFulfil: 3,
      toShip: 1,
      inTransit: 1,
    });
    expect(data?.oldestToFulfil?.getTime()).toBeLessThan(daysAgo(69).getTime());
  });

  test("filters the orders by shipping status", async () => {
    const userId = await createTestUser(testDb);
    const [toShip] = await Promise.all([
      createTestOrder(testDb, userId, "FULFILLED"),
      createTestOrder(testDb, userId, "FULFILLED", {
        shippingStatus: "SHIPPED",
      }),
    ]);
    const { data } = await admin.orders.get({
      query: {
        take: 10,
        q: userId,
        status: ["FULFILLED"],
        shipping: ["PENDING"],
      },
    });
    expect(data?.map(({ id }) => id)).toEqual([toShip.id]);
  });

  test("filters by shipping and period, and sorts by date or total", async () => {
    const userId = await createTestUser(testDb);
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
    const orders = await Promise.all(
      (
        [
          ["FULFILLED", "SHIPPED", 3000, 1],
          ["FULFILLED", "PENDING", 1000, 2],
          ["FULFILLED", "DELIVERED", 2000, 40],
          ["PAID", "PENDING", 5000, 3],
          ["CANCELLED", "PENDING", 9000, 4],
        ] as const
      ).map(([status, shippingStatus, totalAmount, days]) =>
        createTestOrder(testDb, userId, status, {
          shippingStatus,
          totalAmount,
          createdAt: daysAgo(days),
        }),
      ),
    );
    const [shipped, toShip, delivered, paid, cancelled] = orders;
    expectDefined(cancelled);
    expectDefined(shipped);
    expectDefined(toShip);
    expectDefined(delivered);
    expectDefined(paid);
    const ids = async (query: Partial<OrderModel.getQuery>) =>
      (
        await admin.orders.get({
          query: { take: 10, q: userId, ...query },
        })
      ).data?.map(({ id }) => id);

    expect(
      await Promise.all([
        ids({ shipping: ["SHIPPED", "DELIVERED"] }),
        ids({ shipping: ["PENDING"], period: "7d" }),
        ids({ period: "30d", sortBy: "totalAmount" }),
        ids({ period: "30d", sortBy: "totalAmount", sortDir: "asc" }),
        ids({ sortDir: "asc" }),
      ]),
    ).toEqual([
      [shipped.id, delivered.id],
      [toShip.id, paid.id],
      [cancelled.id, paid.id, shipped.id, toShip.id],
      [toShip.id, shipped.id, paid.id, cancelled.id],
      [delivered.id, cancelled.id, paid.id, toShip.id, shipped.id],
    ]);
  });

  test("counts each facet without its own filter, and keeps the stats to the search", async () => {
    const userId = await createTestUser(testDb);
    const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
    await Promise.all(
      (
        [
          ["FULFILLED", "SHIPPED", 3000, 1],
          ["FULFILLED", "PENDING", 1000, 2],
          ["FULFILLED", "DELIVERED", 2000, 40],
          ["PAID", "PENDING", 5000, 3],
          ["CANCELLED", "PENDING", 9000, 4],
          ["PENDING", "PENDING", 9000, 4],
        ] as const
      ).map(([status, shippingStatus, totalAmount, days]) =>
        createTestOrder(testDb, userId, status, {
          shippingStatus,
          totalAmount,
          createdAt: daysAgo(days),
        }),
      ),
    );
    const [{ data }, anyStatus, lastDay] = await Promise.all([
      admin.orders.facets.get({
        query: {
          q: userId,
          status: ["FULFILLED"],
          shipping: ["PENDING"],
          period: "30d",
        },
      }),
      admin.orders.facets.get({ query: { q: userId, period: "30d" } }),
      admin.orders.facets.get({ query: { q: userId, period: "1d" } }),
    ]);
    expect(lastDay.data).toMatchObject({ toShip: 1, toShipInPeriod: 0 });
    expect(anyStatus.data?.shipping).toEqual({
      PENDING: 2,
      SHIPPED: 1,
      DELIVERED: 0,
    });
    expect(data).toMatchObject({
      status: { PENDING: 0, PAID: 1, FULFILLED: 1, CANCELLED: 0, REFUNDED: 0 },
      shipping: { PENDING: 1, SHIPPED: 1, DELIVERED: 0 },
      revenue: [{ currency: "EUR", amount: 9000, orders: 3 }],
      previousRevenue: [{ currency: "EUR", amount: 2000 }],
      paidOrders: 3,
      toFulfil: 1,
      toShip: 1,
      toShipInPeriod: 1,
      inTransit: 1,
    });
  });

  test("rejects invalid filters and sorts", async () => {
    const results = await Promise.all([
      admin.orders.get({
        query: { take: 10, shipping: ["SHIPPED", "SHIPPED"] },
      }),
      admin.orders.get({
        query: { take: 10, period: "2d" as "1d" },
      }),
      admin.orders.get({
        query: { take: 10, sortBy: "number" as "createdAt" },
      }),
      admin.orders.facets.get({
        query: { shipping: ["LOST" as "PENDING"] },
      }),
      admin.orders.get({ query: { take: 10, inventoryId: "stock" } }),
      admin.orders.get({ query: { take: 10, status: ["PAID", "PAID"] } }),
    ]);
    expect(results.map(({ status }) => status)).toEqual(new Array(6).fill(422));
  });

  test("keeps the facets and the shipping to admins", async () => {
    const order = await createTestOrder(
      testDb,
      await createTestUser(testDb),
      "FULFILLED",
    );
    const [facets, shipping] = await Promise.all([
      user.orders.facets.get({ query: {} }),
      user.orders({ id: order.id }).shipping.patch({
        shippingStatus: "SHIPPED",
        trackingNumber: "X",
      }),
    ]);
    expect([facets.status, shipping.status]).toEqual([403, 403]);
  });

  test("rejects an empty or oversized search", async () => {
    const results = await Promise.all(
      ["", "x".repeat(101)].map((q) =>
        admin.orders.get({ query: { take: 10, q } }),
      ),
    );
    expect(results.map(({ status }) => status)).toEqual([422, 422]);
  });

  test("searches LIKE wildcards literally", async () => {
    await createTestOrder(testDb, await createTestUser(testDb));
    const results = await Promise.all(
      ["%", "_"].map((q) => admin.orders.get({ query: { take: 1, q } })),
    );
    expect(results.map(({ data }) => data?.length)).toEqual([0, 0]);
  });

  test("only ships to France", async () => {
    const { id: variantId } = await createTestVariant(testDb);
    const results = await Promise.all(
      ["fr", "BE", "FRA"].map((country) =>
        user.orders.checkout.post({
          items: [{ variantId, quantity: 1 }],
          shippingAddress: { ...shippingAddress, country: country as "FR" },
          locale: LOCALE,
        }),
      ),
    );
    expect(results.map(({ status }) => status)).toEqual([422, 422, 422]);
  });

  test("refuses an address that does not exist and asks to confirm a doubtful one", async () => {
    const { id: variantId } = await createTestVariant(testDb, { stock: 5 });
    const checkout = (line1: string, addressConfirmed?: boolean) =>
      user.orders.checkout.post({
        items: [{ variantId, quantity: 1 }],
        shippingAddress: { ...shippingAddress, line1 },
        locale: LOCALE,
        ...(addressConfirmed === undefined ? {} : { addressConfirmed }),
      });
    const [unknown, unknownConfirmed, doubtful, outage] = await Promise.all([
      checkout(UNKNOWN_STREET),
      checkout(UNKNOWN_STREET, true),
      checkout(DOUBTFUL_STREET),
      checkout(OUTAGE_STREET),
    ]);
    expect(unknown.error).toMatchObject({
      status: 422,
      value: { code: "ADDRESS_NOT_FOUND" },
    });
    expect(unknownConfirmed.error).toMatchObject({
      status: 422,
      value: { code: "ADDRESS_NOT_FOUND" },
    });
    expect(doubtful.error).toMatchObject({
      status: 409,
      value: { code: "ADDRESS_UNCONFIRMED" },
    });
    expect(outage.status).toBe(201);
    const confirmed = await checkout(DOUBTFUL_STREET, true);
    expect(confirmed.status).toBe(201);
    expect(confirmed.data?.order.shippingAddress).toMatchObject({
      line1: DOUBTFUL_STREET,
    });
  });

  test("still returns an order stored with a legacy country code", async () => {
    const order = await createTestOrder(
      testDb,
      await createTestUser(testDb),
      "PAID",
      { shippingAddress: { ...shippingAddress, country: "fr" } },
    );
    const { data, status } = await admin.orders({ id: order.id }).get();
    expect(status).toBe(200);
    expect(data?.shippingAddress).toMatchObject({ country: "fr" });
  });

  test("reports the order lists to refetch only when an update succeeds", async () => {
    const order = await createTestOrder(
      testDb,
      await createTestUser(testDb),
      "PAID",
    );
    const fulfilled = await admin.orders({ id: order.id }).status.patch({
      status: "FULFILLED",
    });
    const shipped = await admin.orders({ id: order.id }).shipping.patch({
      shippingStatus: "SHIPPED",
      trackingNumber: "6A12345678901",
    });
    const refused = await admin.orders({ id: order.id }).status.patch({
      status: "CANCELLED",
    });
    expect([fulfilled.status, shipped.status, refused.status]).toEqual([
      200, 200, 409,
    ]);
    for (const { response } of [fulfilled, shipped]) {
      expect(response.headers.get("x-furin-queries")).toContain(
        "/orders/facets",
      );
    }
    expect(fulfilled.response.headers.get("x-furin-queries")).toContain(
      "/products/facets",
    );
    expect(refused.response.headers.get("x-furin-queries")).toBeNull();
  });

  test("requires a session", async () => {
    const { status } = await treaty(ordersRouter).orders.get({
      query: { take: 10 },
    });
    expect(status).toBe(401);
  });
});

afterAll(() => expectNoDrift(testDb));
