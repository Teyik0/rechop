import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { ordersRouter } from "@spice-world/server/modules/orders";
import type { OrderStatus } from "@spice-world/server/modules/orders/model";
import { SHOP_TIME_ZONE } from "@spice-world/server/modules/orders/model";

import { testDb } from "../setup";
import {
  createSessionCookie,
  createTestOrder,
  createTestUser,
  expectDefined,
} from "../utils/helper";

const admin = treaty(ordersRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});
const user = treaty(ordersRouter, {
  headers: { cookie: await createSessionCookie(testDb, "customer") },
});

const daysAgo = (days: number) => new Date(Date.now() - days * 86_400_000);
const shopOffset = (date: Date) =>
  new Intl.DateTimeFormat("en", {
    timeZone: SHOP_TIME_ZONE,
    timeZoneName: "longOffset",
  })
    .formatToParts(date)
    .find(({ type }) => type === "timeZoneName")
    ?.value.slice(3) ?? "";
const shopMidnight = (date = new Date()) => {
  const day = new Intl.DateTimeFormat("en-CA", {
    timeZone: SHOP_TIME_ZONE,
  }).format(date);
  const probe = new Date(`${day}T00:00:00Z`);
  return new Date(`${day}T00:00:00${shopOffset(probe)}`).getTime();
};
const shopDate = (date: Date) =>
  new Date(
    new Intl.DateTimeFormat("en-CA", { timeZone: SHOP_TIME_ZONE }).format(date),
  );

describe.concurrent("orders revenue", () => {
  test("sums paid orders per shop day, against the previous period, as the facets do", async () => {
    const userId = await createTestUser(testDb);
    const order = (
      status: OrderStatus,
      totalAmount: number,
      days: number,
      createdAt = daysAgo(days),
    ) => createTestOrder(testDb, userId, status, { totalAmount, createdAt });
    const midnight = shopMidnight();
    const windowStart = shopMidnight(daysAgo(29));
    await Promise.all([
      order("PAID", 1000, 0),
      order("FULFILLED", 2000, 1),
      order("PAID", 4000, 10),
      order("FULFILLED", 8000, 40),
      order("PAID", 16_000, 70),
      order("REFUNDED", 99, 0),
      order("CANCELLED", 99, 0),
      order("PENDING", 99, 0),
      order("PAID", 300, 0, new Date(midnight + 1_800_000)),
      order("PAID", 500, 1, new Date(midnight - 1_800_000)),
      order("PAID", 70, 29, new Date(windowStart)),
      order("PAID", 90, 30, new Date(windowStart - 1)),
    ]);

    const revenueOf = async (period: "7d" | "30d" | "90d") => {
      const { data } = await admin.orders.revenue.get({ query: { period } });
      expectDefined(data);
      return {
        ...data,
        total: data.days.reduce((sum, { revenue }) => sum + revenue, 0),
      };
    };
    const [week, month, quarter, facets] = await Promise.all([
      revenueOf("7d"),
      revenueOf("30d"),
      revenueOf("90d"),
      admin.orders.facets.get({ query: {} }),
    ]);
    expect(facets.data).toMatchObject({
      revenue: month.total,
      previousRevenue: month.previousRevenue,
      paidOrders: 6,
    });
    expect(month.days).toHaveLength(30);
    expect(month.days.at(0)).toEqual({
      date: shopDate(daysAgo(29)),
      revenue: 70,
      orders: 1,
    });
    expect(month.days.slice(-2)).toEqual([
      { date: shopDate(daysAgo(1)), revenue: 2500, orders: 2 },
      { date: shopDate(new Date()), revenue: 1300, orders: 2 },
    ]);
    expect(
      [week, month, quarter].map(({ days, total, previousRevenue }) => [
        days.length,
        total,
        previousRevenue,
      ]),
    ).toEqual([
      [7, 3800, 4000],
      [30, 7870, 8090],
      [90, 31_960, 0],
    ]);
  });

  test("rejects a missing or unknown period", async () => {
    const results = await Promise.all([
      admin.orders.revenue.get({ query: { period: "1y" as "7d" } }),
      admin.orders.revenue.get({ query: {} as { period: "7d" } }),
    ]);
    expect(results.map(({ status }) => status)).toEqual([422, 422]);
  });

  test("keeps the revenue to admins", async () => {
    const { status } = await user.orders.revenue.get({
      query: { period: "30d" },
    });
    expect(status).toBe(403);
  });
});
