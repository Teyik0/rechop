import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import {
  PROXY_SECRET_HEADER,
  PUBLIC_ORIGIN_HEADER,
  SHOPPER_IP_HEADER,
} from "@rechop/server/client";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { eq } from "drizzle-orm";

import {
  createCheckout,
  createRechop,
  watchQuote,
} from "../../../../packages/sdk/src/index";
import { orderTable } from "../../drizzle/schema";
import { testDb } from "../setup";

const PROXY_SECRET = "a-proxy-secret-long-enough-for-the-env-schema";
Bun.env.PROXY_SECRET = PROXY_SECRET;
const { api } = await import("@rechop/server/api");
const helper = await import("../utils/helper");
const { expectNoDrift, LOCALE, mockStripe, randomLowerString } = helper;
const expectDefined: <T>(value: T) => asserts value is NonNullable<T> =
  helper.expectDefined;
const { guestEmail } = await import("../utils/guests");
const { openPickup } = await import("../utils/parcels");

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

let stripe: Awaited<ReturnType<typeof mockStripe>>;
let shop: Awaited<ReturnType<typeof openPickup>>;
let origin: string;

beforeAll(async () => {
  stripe = await mockStripe();
  shop = await openPickup();
  origin = originOf(`${shop.store.handle}.example.com`);
  const window = Object.assign(new EventTarget(), {
    localStorage: new MemoryStorage(),
    location: { href: `${origin}/${LOCALE}/checkout` },
  });
  Object.assign(globalThis, { window, document: {} });
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
  Reflect.deleteProperty(globalThis, "window");
  Reflect.deleteProperty(globalThis, "document");
});

const shopper = () => {
  const ip = `203.0.113.${Math.floor(Math.random() * 254) + 1}-${randomLowerString(6)}`;
  return createRechop({
    storeId: shop.store.id,
    apiUrl: "http://localhost",
    fetch: Object.assign(
      async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
        const headers = new Headers(init?.headers);
        headers.set("origin", origin);
        headers.set(PUBLIC_ORIGIN_HEADER, origin);
        headers.set(SHOPPER_IP_HEADER, ip);
        headers.set(PROXY_SECRET_HEADER, PROXY_SECRET);
        return await api.handle(
          new Request(String(input), { ...init, headers }),
        );
      },
      { preconnect: fetch.preconnect },
    ),
  });
};

describe("The SDK's quote", () => {
  test.serial(
    "keeps the price without the code once codes are tried too often, and drops what is no longer sold",
    async () => {
      const rechop = shopper();
      const sold = await shop.stockAt({ near: 5 }, 1000);
      const gone = Bun.randomUUIDv7();
      rechop.cart.clear();
      rechop.cart.add({ variantId: sold.id, quantity: 1 });
      const watch = watchQuote(rechop, { locale: LOCALE });
      let tries = 0;
      do {
        tries += 1;
        if (tries === 11) {
          rechop.cart.add({ variantId: gone, quantity: 1 });
        }
        rechop.cart.setCode(`T${randomLowerString(12).toUpperCase()}`);
        // biome-ignore lint/performance/noAwaitInLoops: each code is tried after the previous one is counted
        await watch.price();
      } while (!watch.get().failed && tries < 20);
      expect(tries).toBe(11);
      expect(watch.get()).toMatchObject({
        failed: { code: "DISCOUNT_ATTEMPTS_EXCEEDED" },
        quote: { totalAmount: expect.any(Number), discount: null },
        pending: false,
        removed: true,
      });
      expect(rechop.cart.get().items.map(({ variantId }) => variantId)).toEqual(
        [sold.id],
      );
    },
  );

  test.serial(
    "orders without the code once the price was given without it",
    async () => {
      const rechop = shopper();
      const [{ data: store }, { data: legal }] = await Promise.all([
        rechop.store(),
        rechop.legal({ locale: LOCALE }),
      ]);
      expectDefined(store);
      expectDefined(legal?.terms);
      const left: string[] = [];
      const checkout = createCheckout(rechop, {
        locale: LOCALE,
        store,
        termsId: legal.terms.id,
        pages: { thanks: "/fr/thanks", cart: "/fr/cart", withdrawal: "/fr/w" },
        redirect: (url) => left.push(url),
      });
      const stop = checkout.start();
      const variant = await shop.stockAt({ near: 5 }, 900);
      rechop.cart.clear();
      rechop.cart.setReplaces(undefined);
      rechop.cart.add({ variantId: variant.id, quantity: 1 });
      let tries = 0;
      do {
        tries += 1;
        rechop.cart.setCode(`T${randomLowerString(12).toUpperCase()}`);
        // biome-ignore lint/performance/noAwaitInLoops: each code is tried after the previous one is counted
        await checkout.price();
      } while (!checkout.get().failed && tries < 20);
      checkout.accept(true);
      expect(checkout.get()).toMatchObject({
        failed: { code: "DISCOUNT_ATTEMPTS_EXCEEDED" },
        ready: true,
      });
      const email = guestEmail();
      const placed = await checkout.order({
        email,
        name: "Camille Martin",
        address: {
          name: "Camille Martin",
          line1: "8 rue Mercière",
          postalCode: "69002",
          city: "Lyon",
        },
      });
      expectDefined(placed);
      expect(left).toHaveLength(1);
      expect(placed.order.totalAmount).toBe(
        checkout.get().quote?.totalAmount ?? -1,
      );
      const [order] = await testDb.db
        .select({ discountCodeId: orderTable.discountCodeId })
        .from(orderTable)
        .where(eq(orderTable.buyerEmail, email));
      expect(order).toEqual({ discountCodeId: null });
      stop();
    },
  );
});
