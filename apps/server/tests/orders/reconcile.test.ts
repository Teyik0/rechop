import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { STALE_BATCH } from "@spice-world/server/modules/orders/constants";
import { orderService } from "@spice-world/server/modules/orders/service";
import { eq, inArray } from "drizzle-orm";

import { orderTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createTestUser,
  createTestVariant,
  expectDefined,
  expectNoDrift,
  mockStripe,
  shippingAddress,
  shopOrigin,
  stockOf,
} from "../utils/helper";

describe("Expired checkout reconciliation", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;
  let userId: string;

  beforeAll(async () => {
    stripe = await mockStripe();
    userId = await createTestUser(testDb);
  });

  afterAll(() => {
    stripe.restore();
  });

  const checkout = async (variantId: string) => {
    const result = await orderService.createCheckout({
      origin: shopOrigin,
      userId,
      items: [{ variantId, quantity: 1 }],
      shippingAddress,
    });
    if (result instanceof Error) {
      throw result;
    }
    return result.response.order;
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
      const order = await testDb.db.query.order.findFirst({
        where: { id: expired.id },
      });
      if (order?.status !== "PENDING" || passes === 0) {
        return order?.status;
      }
      await orderService.reconcileExpired();
      return await settle(passes - 1);
    };
    expect(await settle(10)).toBe("CANCELLED");
    expect(await stockOf(testDb, variant.id)).toBe(1);
    await expectNoDrift(testDb);
  });
});
