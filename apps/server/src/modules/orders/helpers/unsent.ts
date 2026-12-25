import type { Tx } from "@rechop/server/lib/db";
import type { SQL, SQLWrapper } from "drizzle-orm";
import {
  and,
  asc,
  count,
  eq,
  exists,
  isNotNull,
  isNull,
  lte,
  ne,
  not,
  or,
  sql,
} from "drizzle-orm";
import { alias, QueryBuilder } from "drizzle-orm/pg-core";

import {
  fulfillmentTable,
  orderTable,
  paymentAccountTable,
  withdrawalTable,
} from "../../../../drizzle/schema";
import { MAX_RECEIPTS_A_DAY } from "../../withdrawals/constants";
import { RESEND_HOURS } from "../constants";

const notGivenUp = (since: SQLWrapper) =>
  sql`${since} > now() - make_interval(hours => ${RESEND_HOURS}::int)`;

export const confirmationUnsent = and(
  eq(orderTable.status, "PAID"),
  isNull(orderTable.confirmedEmailAt),
);

const readyToCollect = and(
  eq(fulfillmentTable.status, "PREPARED"),
  eq(orderTable.delivery, "PICKUP"),
  eq(orderTable.status, "PAID"),
);

export const parcelUnsent = and(
  isNull(fulfillmentTable.emailedAt),
  or(isNotNull(fulfillmentTable.shippedAt), readyToCollect),
);

export const confirmationDue = and(
  confirmationUnsent,
  notGivenUp(orderTable.paidAt),
);

export const parcelDue = and(
  isNull(fulfillmentTable.emailedAt),
  or(
    notGivenUp(fulfillmentTable.shippedAt),
    and(readyToCollect, notGivenUp(fulfillmentTable.preparedAt)),
  ),
);

export const receiptUnsent = isNull(withdrawalTable.receiptEmailAt);

const earlier = alias(withdrawalTable, "earlier");

export const receiptHeld = sql<boolean>`(${new QueryBuilder()
  .select({ count: count() })
  .from(earlier)
  .where(
    and(
      eq(earlier.email, withdrawalTable.email),
      sql`${earlier.receivedAt} > ${withdrawalTable.receivedAt} - interval '24 hours'`,
      lte(earlier.receivedAt, withdrawalTable.receivedAt),
      ne(earlier.id, withdrawalTable.id),
    ),
  )}) >= ${MAX_RECEIPTS_A_DAY}`;

export const receiptDue = and(
  receiptUnsent,
  not(receiptHeld),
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
  return { confirmations, parcels: await parcelsWhere(tx, parcelDue) };
}

export const dueReceipts = (tx: Tx) => unsentReceipts(tx, receiptDue);

export const unsentReceiptsOf = (tx: Tx, orderId: string) =>
  unsentReceipts(tx, and(eq(withdrawalTable.orderId, orderId), receiptUnsent));

const parcelsWhere = (tx: Tx, unsent: SQL | undefined) =>
  tx
    .select({
      id: fulfillmentTable.orderId,
      fulfillmentId: fulfillmentTable.id,
    })
    .from(fulfillmentTable)
    .innerJoin(orderTable, eq(orderTable.id, fulfillmentTable.orderId))
    .where(unsent)
    .orderBy(asc(fulfillmentTable.shippedAt), asc(fulfillmentTable.preparedAt));

export const unsentParcels = (tx: Tx, orderId: string) =>
  parcelsWhere(tx, and(eq(fulfillmentTable.orderId, orderId), parcelUnsent));

export const confirmationMissing = (order: typeof orderTable) =>
  sql<boolean>`(${order.status} = 'PAID' and ${order.confirmedEmailAt} is null and coalesce(${order.paidAt} < now() - interval '1 minute', false))`;

export const receiptMissing = (withdrawal: typeof withdrawalTable) =>
  sql<boolean>`(${withdrawal.receiptEmailAt} is null and ${withdrawal.receivedAt} < now() - interval '1 minute')`;

export const parcelMissing = (parcel: typeof fulfillmentTable) =>
  sql<boolean>`(${parcel.emailedAt} is null and (${parcel.shippedAt} is not null or (${parcel.status} = 'PREPARED' and ${exists(
    new QueryBuilder()
      .select({ id: orderTable.id })
      .from(orderTable)
      .where(
        and(
          eq(orderTable.id, parcel.orderId),
          eq(orderTable.delivery, "PICKUP"),
          eq(orderTable.status, "PAID"),
        ),
      ),
  )})))`;
