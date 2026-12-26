import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PROXY_SECRET_HEADER, SHOPPER_IP_HEADER } from "@rechop/server/client";
import { eq } from "drizzle-orm";

import { rateLimitTable } from "../../drizzle/schema";
import { spiceWorldStoreId, testDb } from "../setup";
import { UNKNOWN_STREET, validated } from "../utils/address-validation";

const PROXY_SECRET = "a-proxy-secret-long-enough-for-the-env-schema";
Bun.env.PROXY_SECRET = PROXY_SECRET;
const { LIMITS } = await import("@rechop/server/lib/rate-limit");
const { networkOf } = await import("@rechop/server/lib/network");
const { carrierRouter } = await import("@rechop/server/modules/carriers");
const { discountRouter } = await import("@rechop/server/modules/discounts");
const { guestAt, guestEmail, inFrench } = await import("../utils/guests");
const {
  createSessionCookie,
  createTestVariant,
  deliveryTo,
  mockStripe,
  named,
  randomLowerString,
} = await import("../utils/helper");

const { discounts } = treaty(discountRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

const network = () =>
  `2001:db8:${Array.from({ length: 2 }, () => Math.floor(Math.random() * 65_535).toString(16)).join(":")}`;

const from = (prefix: string, device: number, storeId = spiceWorldStoreId) =>
  guestAt(storeId, {
    [SHOPPER_IP_HEADER]: `${prefix}::${device.toString(16)}`,
    [PROXY_SECRET_HEADER]: PROXY_SECRET,
  });

const newCode = async (minSubtotal?: number) => {
  const code = `L${randomLowerString(12).toUpperCase()}`;
  const { error } = await discounts.post({
    translations: named("limite"),
    codes: { code },
    kind: "PERCENT",
    percent: 10,
    appliesTo: "ORDER",
    ...(minSubtotal && { amounts: [{ currency: "EUR", minSubtotal }] }),
  });
  expect(error).toBeNull();
  return code;
};

describe("Guest limits", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  test.serial(
    "a network places 20 orders an hour in a store, then costs nothing more",
    async () => {
      const variant = await createTestVariant(testDb, { stock: 100 });
      const items = [{ variantId: variant.id, quantity: 1 }];
      const prefix = network();
      const { max } = LIMITS["checkout:guest"];
      const placed = await Promise.all(
        Array.from({ length: max }, (_, device) =>
          from(prefix, device + 1).ask({ items }),
        ),
      );
      expect(placed.map(({ status }) => status)).toEqual(
        Array.from({ length: max }, () => 201),
      );
      const [checks, sessions] = [
        validated.length,
        stripe.create.mock.calls.length,
      ];
      const refused = await from(prefix, 999).ask({ items });
      expect(refused.error).toMatchObject({
        status: 429,
        value: { code: "CHECKOUT_LIMIT_REACHED" },
      });
      expect(validated).toHaveLength(checks);
      expect(stripe.create).toHaveBeenCalledTimes(sessions);
      const elsewhere = await from(network(), 1).ask({ items });
      expect(elsewhere.error).toBeNull();
    },
    40_000,
  );

  test.serial(
    "an address is taken as typed once the checks of the day are used up",
    async () => {
      const variant = await createTestVariant(testDb);
      const order = {
        delivery: deliveryTo({ line1: UNKNOWN_STREET }),
        items: [{ variantId: variant.id, quantity: 1 }],
      };
      const key = "address-check:platform:";
      const checked = await from(network(), 1).ask(order);
      expect(checked.error?.value).toMatchObject({ code: "ADDRESS_NOT_FOUND" });
      await testDb.db
        .update(rateLimitTable)
        .set({ count: LIMITS["address-check:platform"].max })
        .where(eq(rateLimitTable.key, key));
      const checks = validated.length;
      const placed = await from(network(), 1).ask(order);
      expect(placed.error).toBeNull();
      expect(validated).toHaveLength(checks);
      await testDb.db.delete(rateLimitTable).where(eq(rateLimitTable.key, key));
    },
  );

  test.serial(
    "a network tries 10 wrong codes a minute, then not even a good one",
    async () => {
      const [variant, code] = await Promise.all([
        createTestVariant(testDb),
        newCode(),
      ]);
      const items = [{ variantId: variant.id, quantity: 1 }];
      const prefix = network();
      const wrong = () => ({
        items,
        discountCode: `X${randomLowerString(12).toUpperCase()}`,
      });
      const half = Array.from({ length: LIMITS["discount:user"].max / 2 });
      const [priced, asked] = await Promise.all([
        Promise.all(
          half.map((_, device) =>
            from(prefix, device + 1).cart.quote.post(wrong(), inFrench),
          ),
        ),
        Promise.all(
          half.map((_, device) => from(prefix, device + 50).ask(wrong())),
        ),
      ]);
      for (const { data } of priced) {
        expect(data).toMatchObject({
          blockedBy: expect.any(String),
          discount: { missing: null, problem: expect.any(String) },
        });
      }
      for (const { error } of asked) {
        expect(error?.value).toMatchObject({ code: "DISCOUNT_CODE_NOT_FOUND" });
      }
      const sessions = stripe.create.mock.calls.length;
      const [quoted, ordered] = await Promise.all([
        from(prefix, 77).cart.quote.post(
          { items, discountCode: code },
          inFrench,
        ),
        from(prefix, 78).ask({ items, discountCode: code }),
      ]);
      for (const { error } of [quoted, ordered]) {
        expect(error).toMatchObject({
          status: 429,
          value: { code: "DISCOUNT_ATTEMPTS_EXCEEDED" },
        });
      }
      expect(stripe.create).toHaveBeenCalledTimes(sessions);
      const without = await from(prefix, 79).cart.quote.post(
        { items },
        inFrench,
      );
      expect(without.error).toBeNull();
    },
  );

  test.serial(
    "a code that exists never uses the attempts up, whether it applies to the cart or not",
    async () => {
      const [variant, applied, short] = await Promise.all([
        createTestVariant(testDb),
        newCode(),
        newCode(10_000_000),
      ]);
      const items = [{ variantId: variant.id, quantity: 1 }];
      const { max } = LIMITS["discount:user"];
      const guest = from(network(), 1);
      for (let time = 0; time < max + 3; time += 1) {
        // biome-ignore lint/performance/noAwaitInLoops: a cart is priced again after each change
        const { data } = await guest.cart.quote.post(
          { items, discountCode: time % 2 ? applied : short },
          inFrench,
        );
        expect(data?.discount).toMatchObject({
          missing: time % 2 ? null : expect.any(Number),
        });
      }
      const wrong = await Promise.all(
        Array.from({ length: max + 1 }, () =>
          guest.cart.quote.post(
            { items, discountCode: `X${randomLowerString(12).toUpperCase()}` },
            inFrench,
          ),
        ),
      );
      expect(wrong.filter(({ error }) => error)).toHaveLength(1);
    },
  );

  test.serial(
    "the email typed never counts: two guests with one email share no limit",
    async () => {
      const variant = await createTestVariant(testDb);
      const email = guestEmail();
      const items = [{ variantId: variant.id, quantity: 1 }];
      const answers = await Promise.all([
        from(network(), 1).ask({ email, items }),
        from(network(), 1).ask({ email, items }),
      ]);
      expect(answers.map(({ status }) => status)).toEqual([201, 201]);
    },
  );

  test.serial(
    "a network searches 60 relay points an hour, whatever the device",
    async () => {
      const prefix = network();
      const search = async (at: string, device: number) => {
        const { error } = await treaty(carrierRouter, {
          headers: {
            [SHOPPER_IP_HEADER]: `${at}::${device.toString(16)}`,
            [PROXY_SECRET_HEADER]: PROXY_SECRET,
          },
        })
          .stores({ storeId: spiceWorldStoreId })
          ["relay-points"].post({ near: { postalCode: "69002" } });
        return (error?.value as { code?: string } | undefined)?.code;
      };
      expect(await search(prefix, 1)).toBe("RELAY_NOT_OFFERED");
      const counted = await testDb.db
        .update(rateLimitTable)
        .set({ count: LIMITS["relay:search"].max })
        .where(
          eq(
            rateLimitTable.key,
            `relay:search:${spiceWorldStoreId}:${networkOf(`${prefix}::1`)}`,
          ),
        )
        .returning({ key: rateLimitTable.key });
      expect(counted).toHaveLength(1);
      expect(await search(prefix, 2)).toBe("RELAY_LIMIT_REACHED");
      expect(await search(network(), 1)).toBe("RELAY_NOT_OFFERED");
    },
  );
});
