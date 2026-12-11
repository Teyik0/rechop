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
      quantity: orderItemTable.quantity,
    })
    .from(orderItemTable)
    .where(
      and(
        eq(orderItemTable.orderId, orderId),
        isNull(orderItemTable.parentId),
        isNull(orderItemTable.giftOf),
      ),
    )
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
          .select({ id: orderItemTable.id })
          .from(orderItemTable)
          .where(
            and(
              eq(orderItemTable.orderId, orderId),
              isNull(orderItemTable.parentId),
              isNull(orderItemTable.giftOf),
              eq(orderItemTable.variantId, cartItemTable.variantId),
              eq(orderItemTable.configKey, cartItemTable.configKey),
              gte(orderItemTable.quantity, cartItemTable.quantity),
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
