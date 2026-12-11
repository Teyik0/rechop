import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import {
  PROXY_SECRET_HEADER,
  PUBLIC_ORIGIN_HEADER,
  SHOPPER_IP_HEADER,
} from "@spice-world/server/client";

import { testDb } from "../setup";

const PROXY_SECRET = "a-proxy-secret-long-enough-for-the-env-schema";
Bun.env.PROXY_SECRET = PROXY_SECRET;
const { ordersRouter } = await import("@spice-world/server/modules/orders");
const {
  createSession,
  createTestVariant,
  LOCALE,
  randomLowerString,
  shippingAddress,
  shopOrigin,
} = await import("../utils/helper");

const shopperFrom = async (ip: string) => {
  const { cookie } = await createSession(testDb, "customer");
  const { orders } = treaty(ordersRouter, {
    headers: {
      cookie,
      [PUBLIC_ORIGIN_HEADER]: shopOrigin,
      [SHOPPER_IP_HEADER]: ip,
      [PROXY_SECRET_HEADER]: PROXY_SECRET,
    },
  });
  return { orders };
};

describe.concurrent("Checkout code attempts", () => {
  test("limits code attempts per IP across customers", async () => {
    const ip = `198.51.100.${Math.floor(Math.random() * 254) + 1}-${randomLowerString(6)}`;
    const shoppers = await Promise.all(
      Array.from({ length: 4 }, () => shopperFrom(ip)),
    );
    const variant = await createTestVariant(testDb, { price: 1000 });
    const attempt = ({ orders }: (typeof shoppers)[number]) =>
      orders.checkout.post({
        items: [{ variantId: variant.id, quantity: 1 }],
        shippingAddress,
        locale: LOCALE,
        discountCode: `T${randomLowerString(12).toUpperCase()}`,
      });
    const outcomes = await Promise.all(
      shoppers.flatMap((shopper) =>
        Array.from({ length: 8 }, () => attempt(shopper)),
      ),
    );
    expect(outcomes.filter(({ status }) => status === 429)).toMatchObject(
      Array.from({ length: 2 }, () => ({
        error: { value: { code: "DISCOUNT_ATTEMPTS_EXCEEDED" } },
      })),
    );
    expect(outcomes.filter(({ status }) => status !== 429)).toMatchObject(
      Array.from({ length: 30 }, () => ({
        error: { value: { code: "DISCOUNT_CODE_NOT_FOUND" } },
      })),
    );
    expect(await attempt(await shopperFrom(`${ip}-other`))).toMatchObject({
      error: { value: { code: "DISCOUNT_CODE_NOT_FOUND" } },
    });
  });
});
