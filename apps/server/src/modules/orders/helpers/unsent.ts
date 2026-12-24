import type { Tx } from "@rechop/server/lib/db";
import type { SQL, SQLWrapper } from "drizzle-orm";
import { and, asc, eq, isNotNull, isNull, ne, or, sql } from "drizzle-orm";

import {
  fulfillmentTable,
  orderTable,
  paymentAccountTable,
  withdrawalTable,
} from "../../../../drizzle/schema";
import { RESEND_HOURS } from "../constants";

const notGivenUp = (since: SQLWrapper) =>
  sql`${since} > now() - make_interval(hours => ${RESEND_HOURS}::int)`;

export const confirmationUnsent = and(
  eq(orderTable.status, "PAID"),
  isNull(orderTable.confirmedEmailAt),
);

export const shippingUnsent = and(
  isNotNull(fulfillmentTable.shippedAt),
  isNull(fulfillmentTable.shippedEmailAt),
);

export const confirmationDue = and(
  confirmationUnsent,
  notGivenUp(orderTable.paidAt),
);

export const shippingDue = and(
  shippingUnsent,
  notGivenUp(fulfillmentTable.shippedAt),
);

export const receiptUnsent = isNull(withdrawalTable.receiptEmailAt);

export const receiptDue = and(
  receiptUnsent,
  notGivenUp(withdrawalTable.receivedAt),
);

const refundsReadable = or(
  isNull(orderTable.stripePaymentIntentId),
  ne(paymentAccountTable.status, "DISCONNECTED"),
);

const unsentReceipts = (tx: Tx, unsent: SQL | undefined) =>
  tx
    .select({
      id: withdrawalTable.id,
      email: withdrawalTable.email,
      storeId: withdrawalTable.storeId,
    })
    .from(withdrawalTable)
    .where(unsent)
    .orderBy(asc(withdrawalTable.receivedAt));

export async function unsentEmails(tx: Tx) {
  const confirmations = await tx
    .select({
      id: orderTable.id,
      paymentAccountId: paymentAccountTable.id,
      stripeAccountId: paymentAccountTable.stripeAccountId,
    })
    .from(orderTable)
    .innerJoin(
      paymentAccountTable,
      eq(paymentAccountTable.id, orderTable.paymentAccountId),
    )
    .where(and(confirmationDue, refundsReadable))
    .orderBy(asc(orderTable.paidAt));
  const shipments = await tx
    .select({
      id: fulfillmentTable.orderId,
      fulfillmentId: fulfillmentTable.id,
    })
    .from(fulfillmentTable)
    .where(shippingDue)
    .orderBy(asc(fulfillmentTable.shippedAt));
  return { confirmations, shipments };
}

export const dueReceipts = (tx: Tx) => unsentReceipts(tx, receiptDue);

export const unsentReceiptsOf = (tx: Tx, orderId: string) =>
  unsentReceipts(tx, and(eq(withdrawalTable.orderId, orderId), receiptUnsent));

export const unsentParcels = (tx: Tx, orderId: string) =>
  tx
    .select({
      id: fulfillmentTable.orderId,
      fulfillmentId: fulfillmentTable.id,
    })
    .from(fulfillmentTable)
    .where(and(eq(fulfillmentTable.orderId, orderId), shippingUnsent))
    .orderBy(asc(fulfillmentTable.shippedAt));

export const confirmationMissing = (order: typeof orderTable) =>
  sql<boolean>`(${order.status} = 'PAID' and ${order.confirmedEmailAt} is null and coalesce(${order.paidAt} < now() - interval '1 minute', false))`;

export const shippingMissing = (parcel: typeof fulfillmentTable) =>
  sql<boolean>`(${parcel.shippedEmailAt} is null and ${parcel.shippedAt} is not null)`;

export const receiptMissing = (withdrawal: typeof withdrawalTable) =>
  sql<boolean>`(${withdrawal.receiptEmailAt} is null and ${withdrawal.receivedAt} < now() - interval '1 minute')`;
