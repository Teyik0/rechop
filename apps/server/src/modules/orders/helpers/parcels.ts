import type { Tx } from "@rechop/server/lib/db";
import type { SQL } from "drizzle-orm";
import { and, asc, eq, inArray } from "drizzle-orm";

import {
  fulfillmentTable,
  orderItemInventoryTable,
} from "../../../../drizzle/schema";
import { moveLevels } from "../../locations/helpers/levels";
import { lockLocations } from "../../locations/helpers/queries";
import { refreshMoved } from "../../products/helpers/listing";
import { lockStock } from "../../products/helpers/stock";
import { STOCK_CHANGES } from "../constants";

interface Taken {
  inventoryId: string | null;
  locationId: string;
  quantity: number;
}

export const unshippedOf = (orderIds: string[]) =>
  and(
    inArray(fulfillmentTable.orderId, orderIds),
    inArray(fulfillmentTable.status, ["PENDING", "PREPARED"]),
  );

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

async function lockHeld(tx: Tx, parcels: SQL | undefined) {
  const held = await lockParcels(tx, parcels);
  await lockLocations(
    tx,
    held.map(({ locationId }) => locationId),
  );
  await lockStock(
    tx,
    held.flatMap(({ inventoryId }) => inventoryId ?? []),
  );
  return held;
}

export const lockUnshipped = (tx: Tx, orderId: string) =>
  lockHeld(tx, unshippedOf([orderId]));

export const shiftStock = (
  tx: Tx,
  taken: Taken[],
  change: keyof typeof STOCK_CHANGES,
) => shiftEach(tx, taken, () => change);

export const levelDeltas = (
  { inventoryId, locationId, quantity }: Taken,
  change: keyof typeof STOCK_CHANGES,
) => {
  const { onHand, reserved } = STOCK_CHANGES[change];
  return inventoryId
    ? [
        {
          inventoryId,
          locationId,
          onHand: onHand * quantity,
          reserved: reserved * quantity,
        },
      ]
    : [];
};

const shiftEach = <Row extends Taken>(
  tx: Tx,
  taken: Row[],
  changeOf: (row: Row) => keyof typeof STOCK_CHANGES,
) =>
  moveLevels(
    tx,
    taken.flatMap((row) => levelDeltas(row, changeOf(row))),
  );

export async function prepareStock(tx: Tx, fulfillmentId: string) {
  await shiftStock(
    tx,
    await lockHeld(tx, eq(fulfillmentTable.id, fulfillmentId)),
    "fulfil",
  );
}

export async function cancelParcels(tx: Tx, orderIds: string[]) {
  await tx
    .update(fulfillmentTable)
    .set({ status: "CANCELLED" })
    .where(unshippedOf(orderIds));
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
