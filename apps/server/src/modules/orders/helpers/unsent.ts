import type { Tx } from "@rechop/server/lib/db";
import type { SQL, SQLWrapper } from "drizzle-orm";
import {
  and,
  asc,
  count,
  eq,
  exists,
  gte,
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
  locationTable,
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

const givenAt = (
  parcel: Pick<typeof fulfillmentTable, "createdAt">,
): SQL<Date> => sql`greatest(${orderTable.paidAt}, ${parcel.createdAt})`;

const wantsAlerts = (
  parcel: Pick<typeof fulfillmentTable, "createdAt" | "locationId">,
) =>
  and(
    eq(locationTable.id, parcel.locationId),
    isNotNull(locationTable.alertEmail),
    gte(givenAt(parcel), locationTable.alertsFrom),
  );

export const alertUnsent = and(
  eq(fulfillmentTable.status, "PENDING"),
  isNull(fulfillmentTable.alertedAt),
  eq(orderTable.status, "PAID"),
  exists(
    new QueryBuilder()
      .select({ id: locationTable.id })
      .from(locationTable)
      .where(wantsAlerts(fulfillmentTable)),
  ),
);

export const alertDue = and(alertUnsent, notGivenUp(givenAt(fulfillmentTable)));

export const DUE = { alert: alertDue, confirmation: confirmationDue };
export const UNSENT = {
  alert: alertUnsent,
  confirmation: confirmationUnsent,
};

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

const paidOrders = (tx: Tx) =>
  tx
    .select({
      id: orderTable.id,
      paidAt: orderTable.paidAt,
      paymentAccountId: orderTable.paymentAccountId,
      stripeAccountId: paymentAccountTable.stripeAccountId,
    })
    .from(orderTable)
    .innerJoin(
      paymentAccountTable,
      eq(paymentAccountTable.id, orderTable.paymentAccountId),
    )
    .$dynamic();

export async function unsentEmails(tx: Tx) {
  const orders = await paidOrders(tx)
    .where(and(confirmationDue, refundsReadable))
    .union(
      paidOrders(tx)
        .innerJoin(
          fulfillmentTable,
          eq(fulfillmentTable.orderId, orderTable.id),
        )
        .where(and(alertDue, refundsReadable)),
    )
    .orderBy(({ paidAt }) => asc(paidAt));
  return { orders, parcels: await parcelsWhere(tx, parcelDue) };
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

export const unsentAlerts = (tx: Tx, orderId: string, unsent = alertUnsent) =>
  parcelsWhere(tx, and(eq(fulfillmentTable.orderId, orderId), unsent));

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

export const alertMissing = (parcel: typeof fulfillmentTable) =>
  sql<boolean>`(${parcel.status} = 'PENDING' and ${parcel.alertedAt} is null and ${exists(
    new QueryBuilder()
      .select({ id: orderTable.id })
      .from(orderTable)
      .innerJoin(locationTable, wantsAlerts(parcel))
      .where(
        and(
          eq(orderTable.id, parcel.orderId),
          eq(orderTable.status, "PAID"),
          sql`${givenAt(parcel)} < now() - interval '1 minute'`,
        ),
      ),
  )})`;
