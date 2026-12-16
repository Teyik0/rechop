import type { Tx } from "@rechop/server/lib/db";
import { asc, eq, inArray } from "drizzle-orm";

import {
  inventoryTable,
  orderItemInventoryTable,
  orderItemTable,
} from "../../../../drizzle/schema";
import { moveLevels } from "../../locations/helpers/levels";
import { lockLocations } from "../../locations/helpers/queries";
import { refreshMoved } from "../../products/helpers/listing";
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

const shippedFrom = (tx: Pick<Tx, "select">, orderId: string) =>
  tx
    .select({
      inventoryId: orderItemInventoryTable.inventoryId,
      locationId: orderItemInventoryTable.locationId,
      quantity: orderItemInventoryTable.quantity,
    })
    .from(orderItemInventoryTable)
    .innerJoin(
      orderItemTable,
      eq(orderItemTable.id, orderItemInventoryTable.orderItemId),
    )
    .where(eq(orderItemTable.orderId, orderId));

export async function lockOrderStock(tx: Tx, orderId: string) {
  const taken = await shippedFrom(tx, orderId);
  await lockLocations(
    tx,
    taken.map(({ locationId }) => locationId),
  );
  const inventoryIds = taken.flatMap(({ inventoryId }) => inventoryId ?? []);
  if (inventoryIds.length) {
    await tx
      .select({ id: inventoryTable.id })
      .from(inventoryTable)
      .where(inArray(inventoryTable.id, inventoryIds))
      .orderBy(asc(inventoryTable.id))
      .for("update");
  }
}

export const orderStock = shippedFrom;

export async function moveStock(
  tx: Tx,
  taken: { inventoryId: string | null; locationId: string; quantity: number }[],
  change: keyof typeof STOCK_CHANGES,
  organizationId: string,
) {
  const { onHand, reserved } = STOCK_CHANGES[change];
  const moves = await moveLevels(
    tx,
    taken.flatMap(({ inventoryId, locationId, quantity }) =>
      inventoryId
        ? [
            {
              inventoryId,
              locationId,
              onHand: onHand * quantity,
              reserved: reserved * quantity,
            },
          ]
        : [],
    ),
  );
  return onHand === reserved
    ? {}
    : await refreshMoved(tx, moves, organizationId);
}
