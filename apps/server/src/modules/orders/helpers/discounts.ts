import type { Tx } from "@spice-world/server/lib/db";
import { eq, inArray, sql } from "drizzle-orm";

import { discountCodeTable, orderTable } from "../../../../drizzle/schema";
import type { Promotion } from "../../discounts/helpers/engine";

export async function moveUses(tx: Tx, orderId: string, delta: 1 | -1) {
  await tx
    .update(discountCodeTable)
    .set({ used: sql`${discountCodeTable.used} + ${delta}::int` })
    .where(
      inArray(
        discountCodeTable.id,
        tx
          .select({ id: orderTable.discountCodeId })
          .from(orderTable)
          .where(eq(orderTable.id, orderId)),
      ),
    );
}

const COUPON_NAME_LENGTH = 40;

export const couponName = (promotions: Promotion[]) =>
  promotions
    .filter(({ status }) => status === "applied")
    .map(({ code, name }) => code ?? name)
    .join(" + ")
    .slice(0, COUPON_NAME_LENGTH);
