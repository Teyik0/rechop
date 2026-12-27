import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  PROXY_SECRET_HEADER,
  PUBLIC_ORIGIN_HEADER,
  SHOPPER_IP_HEADER,
} from "@rechop/server/client";

import { createRechop, watchQuote } from "../../../../packages/sdk/src/index";
import { spiceWorldStoreId, testDb } from "../setup";

const PROXY_SECRET = "a-proxy-secret-long-enough-for-the-env-schema";
Bun.env.PROXY_SECRET = PROXY_SECRET;
const { api } = await import("@rechop/server/api");
const { createTestVariant, LOCALE, randomLowerString, shopOrigin } =
  await import("../utils/helper");

class MemoryStorage {
  readonly #items = new Map<string, string>();

  getItem(key: string) {
    return this.#items.get(key) ?? null;
  }

  setItem(key: string, value: string) {
    this.#items.set(key, value);
  }

  removeItem(key: string) {
    this.#items.delete(key);
  }
}

beforeAll(() => {
  const window = Object.assign(new EventTarget(), {
    localStorage: new MemoryStorage(),
    location: { href: `${shopOrigin}/${LOCALE}/cart` },
  });
  Object.assign(globalThis, { window, document: {} });
});

afterAll(() => {
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "document");
});

const shopperAt = (ip: string) =>
  createRechop({
    storeId: spiceWorldStoreId,
    apiUrl: "http://localhost",
    fetch: Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        headers.set(PUBLIC_ORIGIN_HEADER, shopOrigin);
        headers.set(SHOPPER_IP_HEADER, ip);
        headers.set(PROXY_SECRET_HEADER, PROXY_SECRET);
        return await api.handle(
          new Request(String(input), { ...init, headers }),
        );
      },
      { preconnect: fetch.preconnect },
    ),
  });

describe("The SDK's quote", () => {
  test("keeps the price without the code once codes are tried too often", async () => {
    const rechop = shopperAt(
      `203.0.113.${Math.floor(Math.random() * 254) + 1}-${randomLowerString(6)}`,
    );
    const variant = await createTestVariant(testDb, { price: 1000 });
    rechop.cart.clear();
    rechop.cart.add({ variantId: variant.id, quantity: 1 });
    const watch = watchQuote(rechop, { locale: LOCALE });
    let tries = 0;
    do {
      tries += 1;
      rechop.cart.setCode(`T${randomLowerString(12).toUpperCase()}`);
      // biome-ignore lint/performance/noAwaitInLoops: each code is tried after the previous one is counted
      await watch.price();
    } while (!watch.get().failed && tries < 20);
    expect(watch.get()).toMatchObject({
      failed: { code: "DISCOUNT_ATTEMPTS_EXCEEDED" },
      quote: { totalAmount: expect.any(Number), discount: null },
      pending: false,
    });
    expect(tries).toBe(11);
  });
});
