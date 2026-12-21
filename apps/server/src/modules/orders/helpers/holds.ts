import type { Tx } from "@rechop/server/lib/db";
import { withTenant } from "@rechop/server/lib/db";
import { and, asc, eq, inArray, notInArray, sql } from "drizzle-orm";

import {
  fulfillmentTable,
  orderItemInventoryTable,
  orderTable,
  stockPoolLocationTable,
} from "../../../../drizzle/schema";
import { CheckoutInProgress } from "../errors";
import { moveUses } from "./discounts";
import { cancelParcels, lockParcels, shiftStock, unshippedOf } from "./parcels";
import { now } from "./queries";

export interface Holder {
  customerId: string;
  storeId: string;
}

export const replaceable = ({ customerId, storeId }: Holder) =>
  sql`${and(
    eq(orderTable.customerId, customerId),
    eq(orderTable.storeId, storeId),
    eq(orderTable.status, "PENDING"),
  )}`;

export async function namingOverlap<Refusal extends Error>(
  refusal: Refusal,
  organizationId: string,
  holder: Holder,
  standing: string[],
) {
  const [placed] = await withTenant(organizationId, (tx) =>
    tx
      .select({ id: orderTable.id })
      .from(orderTable)
      .where(and(replaceable(holder), notInArray(orderTable.id, standing)))
      .limit(1),
  );
  return placed ? new CheckoutInProgress() : refusal;
}

export async function heldBy(
  tx: Pick<Tx, "select">,
  { storeId, customerId }: Holder,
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
    .innerJoin(fulfillmentTable, eq(fulfillmentTable.orderId, orderTable.id))
    .innerJoin(
      orderItemInventoryTable,
      eq(orderItemInventoryTable.fulfillmentId, fulfillmentTable.id),
    )
    .where(
      and(
        replaceable({ customerId, storeId }),
        inArray(
          fulfillmentTable.locationId,
          tx
            .select({ id: stockPoolLocationTable.locationId })
            .from(stockPoolLocationTable)
            .where(eq(stockPoolLocationTable.stockPoolId, stockPoolId)),
        ),
      ),
    )
    .groupBy(orderItemInventoryTable.inventoryId);
  return new Map(
    held.flatMap(({ inventoryId, quantity }) =>
      inventoryId ? [[inventoryId, quantity] as const] : [],
    ),
  );
}

export async function lockReplaced(tx: Tx, ids: string[]) {
  const orders = ids.length
    ? await tx
        .select({
          id: orderTable.id,
          codeId: orderTable.discountCodeId,
          couponId: orderTable.stripeCouponId,
        })
        .from(orderTable)
        .where(
          and(inArray(orderTable.id, ids), eq(orderTable.status, "PENDING")),
        )
        .orderBy(asc(orderTable.id))
        .for("no key update")
    : [];
  const orderIds = orders.map(({ id }) => id);
  return {
    orderIds,
    codeIds: orders.flatMap(({ codeId }) => codeId ?? []),
    couponIds: orders.flatMap(({ couponId }) => couponId ?? []),
    releasing: orderIds.length ? inArray(orderTable.id, orderIds) : undefined,
    stock: orderIds.length ? await lockParcels(tx, unshippedOf(orderIds)) : [],
  };
}

type Replaced = Awaited<ReturnType<typeof lockReplaced>>;

export function stockIn(stock: Replaced["stock"], locationIds: string[]) {
  const held = new Map<string, number>();
  for (const { inventoryId, locationId, quantity } of stock) {
    if (inventoryId && locationIds.includes(locationId)) {
      held.set(inventoryId, (held.get(inventoryId) ?? 0) + quantity);
    }
  }
  return held;
}

export async function releaseReplaced(
  tx: Tx,
  { orderIds, codeIds, stock }: Replaced,
) {
  if (!orderIds.length) {
    return [];
  }
  await tx
    .update(orderTable)
    .set({ status: "CANCELLED", closedAt: now })
    .where(inArray(orderTable.id, orderIds));
  await cancelParcels(tx, orderIds);
  for (const codeId of codeIds) {
    // biome-ignore lint/performance/noAwaitInLoops: a transaction runs its statements one at a time
    await moveUses(tx, codeId, -1);
  }
  return await shiftStock(tx, stock, "release");
}
