import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { STALE_BATCH } from "@rechop/server/modules/orders/constants";
import { eq, inArray } from "drizzle-orm";

import { orderTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import type { Shopper } from "../utils/helper";
import {
  createShopper,
  createTestVariant,
  expectDefined,
  expectNoDrift,
  LOCALE,
  mockStripe,
  shippingAddress,
  stockOf,
} from "../utils/helper";

describe("Expired checkout reconciliation", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;
  let shopper: Shopper;

  beforeAll(async () => {
    stripe = await mockStripe();
    shopper = await createShopper(testDb);
  });

  afterAll(() => {
    stripe.restore();
  });

  const checkout = async (variantId: string) => {
    const { data } = await shopper.orders.checkout.post({
      items: [{ variantId, quantity: 1 }],
      shippingAddress,
      locale: LOCALE,
    });
    expectDefined(data);
    return data.order;
  };

  test("settles an expired order behind a full batch of sessions still open", async () => {
    const variant = await createTestVariant(testDb, {
      price: 1000,
      stock: STALE_BATCH + 1,
    });
    const [expired, ...open] = await Promise.all(
      Array.from(
        { length: STALE_BATCH + 1 },
        async () => await checkout(variant.id),
      ),
    );
    expectDefined(expired);
    await testDb.db
      .update(orderTable)
      .set({ expiresAt: new Date(Date.now() - 2000) })
      .where(
        inArray(
          orderTable.id,
          open.map(({ id }) => id),
        ),
      );
    await testDb.db
      .update(orderTable)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(eq(orderTable.id, expired.id));
    stripe.statuses.set(expired.stripeSessionId, "expired");
    const settle = async (passes: number): Promise<string | undefined> => {
      const { data } = await shopper.orders.checkout.post({
        items: [{ variantId: variant.id, quantity: 1 }],
        shippingAddress,
        locale: LOCALE,
      });
      const order = await testDb.db.query.order.findFirst({
        where: { id: expired.id },
      });
      if (data || passes === 0) {
        return order?.status;
      }
      return await settle(passes - 1);
    };
    expect(await settle(10)).toBe("CANCELLED");
    expect(await stockOf(testDb, variant.id)).toBe(0);
    await expectNoDrift(testDb);
  });
});
