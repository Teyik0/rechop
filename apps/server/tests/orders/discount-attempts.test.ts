import { describe, expect, test } from "bun:test";

import { PROXY_SECRET_HEADER, SHOPPER_IP_HEADER } from "@rechop/server/client";

import { spiceWorldStoreId, testDb } from "../setup";

const PROXY_SECRET = "a-proxy-secret-long-enough-for-the-env-schema";
Bun.env.PROXY_SECRET = PROXY_SECRET;
const { createTestVariant, LOCALE, randomLowerString, delivery } =
  await import("../utils/helper");
const { signInShopper } = await import("../utils/shoppers");

const shopperFrom = (ip: string) =>
  signInShopper({
    proxyHeaders: {
      [SHOPPER_IP_HEADER]: ip,
      [PROXY_SECRET_HEADER]: PROXY_SECRET,
    },
    storeId: spiceWorldStoreId,
  });

describe.concurrent("Checkout code attempts", () => {
  test("limits code attempts per IP across customers", async () => {
    const ip = `198.51.100.${Math.floor(Math.random() * 254) + 1}-${randomLowerString(6)}`;
    const shoppers = await Promise.all(
      Array.from({ length: 4 }, () => shopperFrom(ip)),
    );
    const variant = await createTestVariant(testDb, { price: 1000 });
    const attempt = ({ order }: (typeof shoppers)[number]) =>
      order({
        items: [{ variantId: variant.id, quantity: 1 }],
        delivery,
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
