import type { Tx } from "@spice-world/server/lib/db";
import { eq, inArray, sql } from "drizzle-orm";

import { discountCodeTable, orderTable } from "../../../../drizzle/schema";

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
