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
import { payeeColumns } from "./payee";
import { now } from "./queries";

export interface Holder {
  customerId: string | null;
  guestId?: string;
  storeId: string;
}

const placedBy = ({ customerId, guestId, storeId }: Holder) => {
  const byGuest = guestId ? eq(orderTable.guestId, guestId) : sql`false`;
  return and(
    eq(orderTable.storeId, storeId),
    customerId ? eq(orderTable.customerId, customerId) : byGuest,
  );
};

export const replaceable = (holder: Holder) =>
  sql`${and(placedBy(holder), eq(orderTable.status, "PENDING"))}`;

export async function guestOf(
  tx: Tx,
  { replaces, storeId }: { replaces?: string; storeId: string },
) {
  const [named] = replaces
    ? await tx
        .select({
          customerId: orderTable.customerId,
          guestId: orderTable.guestId,
        })
        .from(orderTable)
        .where(
          and(eq(orderTable.id, replaces), eq(orderTable.storeId, storeId)),
        )
    : [];
  const guestId = named?.guestId ?? undefined;
  const [paid] = guestId
    ? await tx
        .select({ id: orderTable.id })
        .from(orderTable)
        .where(
          and(
            placedBy({ customerId: null, guestId, storeId }),
            inArray(orderTable.status, ["PAID", "REFUNDED"]),
          ),
        )
    : [];
  return { guestId, spent: Boolean(named?.customerId ?? paid) };
}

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
  holder: Holder,
  { lastNumber, standing }: CheckoutStart,
) =>
  sql`${and(
    placedBy(holder),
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
      number: orderTable.number,
      sessionId: orderTable.stripeSessionId,
      status: orderTable.status,
      delivery: orderTable.delivery,
      pickup: orderTable.pickup,
      pickupAt: orderTable.pickupAt,
      ...payeeColumns,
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
  if (holder.customerId && !(await hasAccount(tx, holder.customerId))) {
    return new BuyerGone();
  }
  const [newer] = await heldOrders(tx, overlapping(holder, start));
  return newer ? new CheckoutInProgress() : result;
}

export const heldBy = (
  tx: Pick<Tx, "select">,
  holder: Holder,
  stockPoolId: string,
) =>
  tx
    .select({
      locationId: fulfillmentTable.locationId,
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
        replaceable(holder),
        inArray(
          fulfillmentTable.locationId,
          tx
            .select({ id: stockPoolLocationTable.locationId })
            .from(stockPoolLocationTable)
            .where(eq(stockPoolLocationTable.stockPoolId, stockPoolId)),
        ),
      ),
    )
    .groupBy(fulfillmentTable.locationId, orderItemInventoryTable.inventoryId);

export async function lockReplaced(tx: Tx, ids: string[]) {
  const orders = ids.length
    ? await tx
        .select({
          id: orderTable.id,
          codeId: orderTable.discountCodeId,
          couponId: orderTable.stripeCouponId,
          ...payeeColumns,
        })
        .from(orderTable)
        .innerJoin(
          paymentAccountTable,
          eq(paymentAccountTable.id, orderTable.paymentAccountId),
        )
        .where(
          and(inArray(orderTable.id, ids), eq(orderTable.status, "PENDING")),
        )
        .orderBy(asc(orderTable.id))
        .for("no key update", { of: orderTable })
    : [];
  const orderIds = orders.map(({ id }) => id);
  return {
    orderIds,
    codeIds: orders.flatMap(({ codeId }) => codeId ?? []),
    coupons: orders.flatMap(({ couponId, stripeAccountId, disconnected }) =>
      couponId && !disconnected ? [{ couponId, stripeAccountId }] : [],
    ),
    releasing: orderIds.length ? inArray(orderTable.id, orderIds) : undefined,
    stock: orderIds.length ? await lockParcels(tx, unshippedOf(orderIds)) : [],
  };
}

type Replaced = Awaited<ReturnType<typeof lockReplaced>>;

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
