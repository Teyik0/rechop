import type { Tx } from "@rechop/server/lib/db";
import type { SQLWrapper } from "drizzle-orm";
import { and, asc, eq, isNotNull, isNull, sql } from "drizzle-orm";

import {
  fulfillmentTable,
  orderTable,
  paymentAccountTable,
} from "../../../../drizzle/schema";
import { RESEND_HOURS } from "../constants";
import { payeeColumns } from "./payee";

const givenUp = sql`now() - make_interval(hours => ${RESEND_HOURS}::int)`;

const toResend = (since: SQLWrapper) =>
  sql`${since} > ${givenUp} and ${since} < now() - interval '1 minute'`;

export const confirmationUnsent = and(
  eq(orderTable.status, "PAID"),
  isNull(orderTable.confirmedEmailAt),
);

export const shippingUnsent = and(
  isNotNull(fulfillmentTable.shippedAt),
  isNull(fulfillmentTable.shippedEmailAt),
);

export async function unsentEmails(tx: Tx) {
  const confirmations = await tx
    .select({
      id: orderTable.id,
      stripePaymentIntentId: orderTable.stripePaymentIntentId,
      ...payeeColumns,
    })
    .from(orderTable)
    .innerJoin(
      paymentAccountTable,
      eq(paymentAccountTable.id, orderTable.paymentAccountId),
    )
    .where(and(confirmationUnsent, toResend(orderTable.paidAt)))
    .orderBy(asc(orderTable.paidAt));
  const shipments = await tx
    .select({
      id: fulfillmentTable.orderId,
      fulfillmentId: fulfillmentTable.id,
    })
    .from(fulfillmentTable)
    .where(and(shippingUnsent, toResend(fulfillmentTable.shippedAt)))
    .orderBy(asc(fulfillmentTable.shippedAt));
  return { confirmations, shipments };
}

export const confirmationGivenUp = (order: typeof orderTable) =>
  sql<boolean>`(${order.status} = 'PAID' and ${order.confirmedEmailAt} is null and coalesce(${order.paidAt} <= ${givenUp}, false))`;

export const shippingGivenUp = (parcel: typeof fulfillmentTable) =>
  sql<boolean>`(${parcel.shippedEmailAt} is null and coalesce(${parcel.shippedAt} <= ${givenUp}, false))`;
