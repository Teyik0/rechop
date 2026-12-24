import type { Tx } from "@rechop/server/lib/db";
import type { SQL } from "drizzle-orm";
import { and, asc, eq, gt, inArray, ne, or, sql } from "drizzle-orm";

import {
  fulfillmentTable,
  orderItemInventoryTable,
  orderTable,
  paymentAccountTable,
  stockPoolLocationTable,
} from "../../../../drizzle/schema";
import { hasAccount } from "../../customers/helpers/sheet";
import { BuyerGone, CheckoutInProgress } from "../errors";
import { moveUses } from "./discounts";
import { lastOrderNumber } from "./number";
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

export interface CheckoutStart {
  lastNumber: number;
  standing: string[];
}

export async function checkoutStart(
  tx: Tx,
  holder: Holder,
): Promise<CheckoutStart> {
  const lastNumber = await lastOrderNumber(tx, holder.storeId);
  const standing = await tx
    .select({ id: orderTable.id })
    .from(orderTable)
    .where(replaceable(holder));
  return { lastNumber, standing: standing.map(({ id }) => id) };
}

export const overlapping = (
  { customerId, storeId }: Holder,
  { lastNumber, standing }: CheckoutStart,
) =>
  sql`${and(
    eq(orderTable.customerId, customerId),
    eq(orderTable.storeId, storeId),
    ne(orderTable.status, "CANCELLED"),
    or(
      gt(orderTable.number, lastNumber),
      and(inArray(orderTable.id, standing), ne(orderTable.status, "PENDING")),
    ),
  )}`;

export const heldOrders = (tx: Tx, where: SQL) =>
  tx
    .select({
      id: orderTable.id,
      sessionId: orderTable.stripeSessionId,
      status: orderTable.status,
      paymentAccountId: paymentAccountTable.id,
      stripeAccountId: paymentAccountTable.stripeAccountId,
    })
    .from(orderTable)
    .innerJoin(
      paymentAccountTable,
      eq(paymentAccountTable.id, orderTable.paymentAccountId),
    )
    .where(where);

export async function unlessOverlapped<T>(
  tx: Tx,
  holder: Holder,
  start: CheckoutStart,
  locking: () => Promise<T>,
) {
  const result = await locking();
  if (!(await hasAccount(tx, holder.customerId))) {
    return new BuyerGone();
  }
  const [newer] = await heldOrders(tx, overlapping(holder, start));
  return newer ? new CheckoutInProgress() : result;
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
