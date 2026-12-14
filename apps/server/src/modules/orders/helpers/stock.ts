import type { Tx } from "@rechop/server/lib/db";
import { pgArray } from "@rechop/server/lib/db";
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
) => {
  if (from === "PAID") {
    return "release";
  }
  if (shipping === "PENDING") {
    return "return";
  }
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

export const orderStock = (tx: Tx, orderId: string) =>
  tx
    .select({
      inventoryId: orderItemInventoryTable.inventoryId,
      quantity: orderItemInventoryTable.quantity,
    })
    .from(orderItemInventoryTable)
    .innerJoin(
      orderItemTable,
      eq(orderItemTable.id, orderItemInventoryTable.orderItemId),
    )
    .where(eq(orderItemTable.orderId, orderId));

export async function moveStock(
  tx: Tx,
  taken: { inventoryId: string | null; quantity: number }[],
  change: keyof typeof STOCK_CHANGES,
  organizationId: string,
) {
  const { onHand, reserved } = STOCK_CHANGES[change];
  const quantities = new Map<string, number>();
  for (const { inventoryId, quantity } of taken) {
    if (!inventoryId) {
      continue;
    }
    quantities.set(inventoryId, (quantities.get(inventoryId) ?? 0) + quantity);
  }
  if (!quantities.size) {
    return {};
  }
  const moved = await tx
    .update(inventoryTable)
    .set({
      onHand: sql`${inventoryTable.onHand} + ${onHand}::int * taken.quantity`,
      reserved: sql`${inventoryTable.reserved} + ${reserved}::int * taken.quantity`,
    })
    .from(
      sql`unnest(${pgArray([...quantities.keys()])}::uuid[], ${pgArray([...quantities.values()])}::bigint[]) as taken(id, quantity)`,
    )
    .where(eq(inventoryTable.id, sql`taken.id`))
    .returning({
      id: inventoryTable.id,
      productId: inventoryTable.productId,
      lowStockAt: inventoryTable.lowStockAt,
      after: available.mapWith(Number),
      quantity: sql`taken.quantity`.mapWith(Number),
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
    organizationId,
  );
}
