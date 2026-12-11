import type { Tx } from "@spice-world/server/lib/db";
import { and, eq, exists, gt, gte, isNull, sql } from "drizzle-orm";

import {
  cartItemTable,
  cartTable,
  orderItemTable,
} from "../../../../drizzle/schema";

export async function removeOrdered(
  tx: Tx,
  {
    orderId,
    userId,
    discountCodeId,
  }: { orderId: string; userId: string; discountCodeId: string | null },
) {
  const ordered = tx
    .select({
      variantId: orderItemTable.variantId,
      configKey: orderItemTable.configKey,
      quantity: sql<number>`sum(${orderItemTable.quantity})`.as("quantity"),
    })
    .from(orderItemTable)
    .where(
      and(
        eq(orderItemTable.orderId, orderId),
        isNull(orderItemTable.parentId),
        isNull(orderItemTable.giftOf),
      ),
    )
    .groupBy(orderItemTable.variantId, orderItemTable.configKey)
    .as("ordered");
  await tx
    .select({ userId: cartTable.userId })
    .from(cartTable)
    .where(eq(cartTable.userId, userId))
    .for("no key update");
  await tx.delete(cartItemTable).where(
    and(
      eq(cartItemTable.userId, userId),
      exists(
        tx
          .select({ variantId: ordered.variantId })
          .from(ordered)
          .where(
            and(
              eq(ordered.variantId, cartItemTable.variantId),
              eq(ordered.configKey, cartItemTable.configKey),
              gte(ordered.quantity, cartItemTable.quantity),
            ),
          ),
      ),
    ),
  );
  await tx
    .update(cartItemTable)
    .set({ quantity: sql`${cartItemTable.quantity} - ${ordered.quantity}` })
    .from(ordered)
    .where(
      and(
        eq(cartItemTable.userId, userId),
        eq(cartItemTable.variantId, ordered.variantId),
        eq(cartItemTable.configKey, ordered.configKey),
        gt(cartItemTable.quantity, ordered.quantity),
      ),
    );
  if (discountCodeId) {
    await tx
      .update(cartTable)
      .set({ discountCodeId: null })
      .where(
        and(
          eq(cartTable.userId, userId),
          eq(cartTable.discountCodeId, discountCodeId),
        ),
      );
  }
}
