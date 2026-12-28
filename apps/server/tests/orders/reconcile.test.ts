import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { STALE_BATCH } from "@rechop/server/modules/orders/constants";
import { eq, inArray } from "drizzle-orm";

import { orderTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createTestVariant,
  delivery,
  expectDefined,
  expectNoDrift,
  LOCALE,
  mockStripe,
  sessionOf,
  stockOf,
} from "../utils/helper";
import { createShopper } from "../utils/shoppers";

describe("Expired checkout reconciliation", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
  });

  afterAll(() => {
    stripe.restore();
  });

  const checkout = async (variantId: string) => {
    const { order } = await createShopper(testDb);
    const { data } = await order({
      items: [{ variantId, quantity: 1 }],
      delivery,
    });
    expectDefined(data);
    return data.order;
  };

  test("settles an expired order behind a full batch of sessions still open", async () => {
    const variant = await createTestVariant(testDb, {
      price: 1000,
      stock: STALE_BATCH + 1,
    });
    const query = { query: { locale: LOCALE } };
    const { cart, checkout: pay } = await createShopper(testDb);
    const { error } = await cart.patch(
      { items: { add: [{ variantId: variant.id, quantity: 1 }] } },
      query,
    );
    expect(error).toBeNull();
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
    stripe.statuses.set(await sessionOf(testDb, expired.id), "expired");
    const settle = async (passes: number): Promise<string | undefined> => {
      const { data } = await pay.post({ delivery }, query);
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
