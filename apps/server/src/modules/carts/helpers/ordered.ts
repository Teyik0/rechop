import type { Tx } from "@spice-world/server/lib/db";
import { and, asc, eq, exists, gte, inArray, sql } from "drizzle-orm";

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
      quantity: orderItemTable.quantity,
    })
    .from(orderItemTable)
    .where(eq(orderItemTable.orderId, orderId))
    .as("ordered");
  await tx
    .select({ variantId: cartItemTable.variantId })
    .from(cartItemTable)
    .where(
      and(
        eq(cartItemTable.userId, userId),
        inArray(
          cartItemTable.variantId,
          tx.select({ variantId: ordered.variantId }).from(ordered),
        ),
      ),
    )
    .orderBy(asc(cartItemTable.variantId))
    .for("update");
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
              eq(orderItemTable.variantId, cartItemTable.variantId),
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
