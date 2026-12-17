import type { Tx } from "@rechop/server/lib/db";
import type { SQL } from "drizzle-orm";
import { and, asc, eq, inArray } from "drizzle-orm";

import {
  fulfillmentTable,
  inventoryTable,
  orderItemInventoryTable,
} from "../../../../drizzle/schema";
import { moveLevels } from "../../locations/helpers/levels";
import { lockLocations } from "../../locations/helpers/queries";
import { refreshMoved } from "../../products/helpers/listing";
import { STOCK_CHANGES } from "../constants";

interface Taken {
  inventoryId: string | null;
  locationId: string;
  quantity: number;
}

export const ofOrders = (orderIds: string[]) =>
  inArray(fulfillmentTable.orderId, orderIds);

const unshipped = inArray(fulfillmentTable.status, ["PENDING", "PREPARED"]);

const takenBy = (tx: Pick<Tx, "select">, parcels: SQL | undefined) =>
  tx
    .select({
      inventoryId: orderItemInventoryTable.inventoryId,
      locationId: fulfillmentTable.locationId,
      quantity: orderItemInventoryTable.quantity,
      status: fulfillmentTable.status,
    })
    .from(orderItemInventoryTable)
    .innerJoin(
      fulfillmentTable,
      eq(fulfillmentTable.id, orderItemInventoryTable.fulfillmentId),
    )
    .where(parcels);

export async function lockParcels(
  tx: Pick<Tx, "select">,
  parcels: SQL | undefined,
) {
  await tx
    .select({ id: fulfillmentTable.id })
    .from(fulfillmentTable)
    .where(parcels)
    .orderBy(asc(fulfillmentTable.id))
    .for("no key update");
  return await takenBy(tx, parcels);
}

async function lockStock(tx: Tx, parcels: SQL | undefined) {
  const seen = await lockParcels(tx, parcels);
  await lockLocations(
    tx,
    seen.map(({ locationId }) => locationId),
  );
  const inventoryIds = seen.flatMap(({ inventoryId }) => inventoryId ?? []);
  if (!inventoryIds.length) {
    return seen;
  }
  await tx
    .select({ id: inventoryTable.id })
    .from(inventoryTable)
    .where(inArray(inventoryTable.id, inventoryIds))
    .orderBy(asc(inventoryTable.id))
    .for("update");
  return await takenBy(tx, parcels);
}

export const lockUnshipped = (tx: Tx, orderId: string) =>
  lockStock(tx, and(ofOrders([orderId]), unshipped));

export const shiftStock = (
  tx: Tx,
  taken: Taken[],
  change: keyof typeof STOCK_CHANGES,
) => shiftEach(tx, taken, () => change);

const shiftEach = <Row extends Taken>(
  tx: Tx,
  taken: Row[],
  changeOf: (row: Row) => keyof typeof STOCK_CHANGES,
) =>
  moveLevels(
    tx,
    taken.flatMap((row) => {
      const { onHand, reserved } = STOCK_CHANGES[changeOf(row)];
      return row.inventoryId
        ? [
            {
              inventoryId: row.inventoryId,
              locationId: row.locationId,
              onHand: onHand * row.quantity,
              reserved: reserved * row.quantity,
            },
          ]
        : [];
    }),
  );

export async function prepareStock(tx: Tx, fulfillmentId: string) {
  await shiftStock(
    tx,
    await lockStock(tx, eq(fulfillmentTable.id, fulfillmentId)),
    "fulfil",
  );
}

export async function cancelParcels(tx: Tx, orderIds: string[]) {
  await tx
    .update(fulfillmentTable)
    .set({ status: "CANCELLED" })
    .where(and(ofOrders(orderIds), unshipped));
}

export async function putBack(
  tx: Tx,
  orderId: string,
  taken: Awaited<ReturnType<typeof lockUnshipped>>,
  organizationId: string,
) {
  await cancelParcels(tx, [orderId]);
  return await refreshMoved(
    tx,
    await shiftEach(tx, taken, ({ status }) =>
      status === "PREPARED" ? "return" : "release",
    ),
    organizationId,
  );
}
