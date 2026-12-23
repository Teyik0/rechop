import type { Tx } from "@rechop/server/lib/db";
import type { SQLWrapper } from "drizzle-orm";
import { and, asc, eq, isNotNull, isNull, ne, or, sql } from "drizzle-orm";

import {
  fulfillmentTable,
  orderTable,
  paymentAccountTable,
} from "../../../../drizzle/schema";
import { RESEND_HOURS } from "../constants";

const notGivenUp = (since: SQLWrapper) =>
  sql`${since} > now() - make_interval(hours => ${RESEND_HOURS}::int)`;

const settled = (since: SQLWrapper) =>
  sql`${since} < now() - interval '1 minute'`;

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

const refundsReadable = or(
  isNull(orderTable.stripePaymentIntentId),
  ne(paymentAccountTable.status, "DISCONNECTED"),
);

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
    .where(and(confirmationDue, settled(orderTable.paidAt), refundsReadable))
    .orderBy(asc(orderTable.paidAt));
  const shipments = await tx
    .select({
      id: fulfillmentTable.orderId,
      fulfillmentId: fulfillmentTable.id,
    })
    .from(fulfillmentTable)
    .where(and(shippingDue, settled(fulfillmentTable.shippedAt)))
    .orderBy(asc(fulfillmentTable.shippedAt));
  return { confirmations, shipments };
}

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
  sql<boolean>`(${order.status} = 'PAID' and ${order.confirmedEmailAt} is null and coalesce(${settled(order.paidAt)}, false))`;

export const shippingMissing = (parcel: typeof fulfillmentTable) =>
  sql<boolean>`(${parcel.shippedEmailAt} is null and ${parcel.shippedAt} is not null)`;
