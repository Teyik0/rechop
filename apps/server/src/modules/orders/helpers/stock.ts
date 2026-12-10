import type { Tx } from "@spice-world/server/lib/db";
import { asc, eq, inArray, sql } from "drizzle-orm";

import {
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
} from "../../../../drizzle/schema";
import { available, refreshMoved } from "../../products/helpers/listing";
import { STOCK_CHANGES } from "../constants";
import type * as OrderModel from "../model";

export const refundStockChange = (
  from: OrderModel.OrderStatus,
  shipping: OrderModel.ShippingStatus,
): "release" | "return" | undefined => {
  if (from === "PAID") {
    return "release";
  }
  if (shipping === "PENDING") {
    return "return";
  }
  return undefined;
};

export async function lockOrderStock(tx: Tx, orderId: string) {
  await tx
    .select({ id: inventoryTable.id })
    .from(inventoryTable)
    .where(
      inArray(
        inventoryTable.id,
        tx
          .select({ id: orderItemInventoryTable.inventoryId })
          .from(orderItemInventoryTable)
          .innerJoin(
            orderItemTable,
            eq(orderItemTable.id, orderItemInventoryTable.orderItemId),
          )
          .where(eq(orderItemTable.orderId, orderId)),
      ),
    )
    .orderBy(asc(inventoryTable.id))
    .for("update");
}

export async function moveStock(
  tx: Tx,
  orderId: string,
  change: keyof typeof STOCK_CHANGES,
) {
  const { onHand, reserved } = STOCK_CHANGES[change];
  const ordered = tx
    .select({
      inventoryId: orderItemInventoryTable.inventoryId,
      quantity:
        sql`sum(${orderItemTable.quantity} * ${orderItemInventoryTable.quantityPerUnit})`.as(
          "quantity",
        ),
    })
    .from(orderItemInventoryTable)
    .innerJoin(
      orderItemTable,
      eq(orderItemTable.id, orderItemInventoryTable.orderItemId),
    )
    .where(eq(orderItemTable.orderId, orderId))
    .groupBy(orderItemInventoryTable.inventoryId)
    .as("ordered");
  const moved = await tx
    .update(inventoryTable)
    .set({
      onHand: sql`${inventoryTable.onHand} + ${onHand}::int * ${ordered.quantity}`,
      reserved: sql`${inventoryTable.reserved} + ${reserved}::int * ${ordered.quantity}`,
    })
    .from(ordered)
    .where(eq(ordered.inventoryId, inventoryTable.id))
    .returning({
      id: inventoryTable.id,
      productId: inventoryTable.productId,
      lowStockAt: inventoryTable.lowStockAt,
      after: available.mapWith(Number),
      quantity: sql`${ordered.quantity}`.mapWith(Number),
    });
  const shift = onHand - reserved;
  if (!shift) {
    return {};
  }
  return await refreshMoved(
    tx,
    moved.map(({ quantity, ...move }) => ({
      ...move,
      before: move.after - shift * quantity,
    })),
  );
}
