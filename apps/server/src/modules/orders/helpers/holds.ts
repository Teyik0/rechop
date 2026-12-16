import type { Tx } from "@rechop/server/lib/db";
import { and, eq, inArray, lt, sql } from "drizzle-orm";

import {
  orderItemInventoryTable,
  orderItemTable,
  orderTable,
  stockPoolLocationTable,
} from "../../../../drizzle/schema";
import { HOLD_REPLACEABLE_AFTER } from "../constants";

export interface Holder {
  storeId: string;
  userId: string;
}

export const replaceable = (userId: string) =>
  and(
    eq(orderTable.userId, userId),
    eq(orderTable.status, "PENDING"),
    lt(orderTable.createdAt, sql`now() - ${HOLD_REPLACEABLE_AFTER}::interval`),
  );

export async function heldBy(
  tx: Pick<Tx, "select">,
  { storeId, userId }: Holder,
  stockPoolId: string,
) {
  const held = await tx
    .select({
      inventoryId: orderItemInventoryTable.inventoryId,
      quantity: sql<number>`sum(${orderItemInventoryTable.quantity})`.mapWith(
        Number,
      ),
    })
    .from(orderTable)
    .innerJoin(orderItemTable, eq(orderItemTable.orderId, orderTable.id))
    .innerJoin(
      orderItemInventoryTable,
      eq(orderItemInventoryTable.orderItemId, orderItemTable.id),
    )
    .where(
      and(
        replaceable(userId),
        eq(orderTable.storeId, storeId),
        inArray(
          orderItemInventoryTable.locationId,
          tx
            .select({ id: stockPoolLocationTable.locationId })
            .from(stockPoolLocationTable)
            .where(eq(stockPoolLocationTable.stockPoolId, stockPoolId)),
        ),
      ),
    )
    .groupBy(orderItemInventoryTable.inventoryId);
  return new Map(
    held.map(({ inventoryId, quantity }) => [inventoryId, quantity]),
  );
}
