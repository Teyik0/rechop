import type { Tx } from "@rechop/server/lib/db";
import { and, eq, sql } from "drizzle-orm";

import { orderTable } from "../../../../drizzle/schema";
import type { Payee } from "../../payments/helpers/account";
import type { StripePaymentState } from "../stripe";
import { lockUnshipped, putBack } from "./parcels";
import { now } from "./queries";

const version = sql<string>`${orderTable}.xmin::text`;

export async function readOrderVersion(
  tx: Tx,
  { paymentAccountId }: Payee,
  stripePaymentIntentId: string,
) {
  const [order] = await tx
    .select({ id: orderTable.id, version })
    .from(orderTable)
    .where(
      and(
        eq(orderTable.paymentAccountId, paymentAccountId),
        eq(orderTable.stripePaymentIntentId, stripePaymentIntentId),
      ),
    );
  return order;
}

export async function writePaymentState(
  tx: Tx,
  { organizationId }: Payee,
  seen: { id: string; version: string },
  { refunded, disputed, lost }: StripePaymentState,
) {
  const [order] = await tx
    .select({
      status: orderTable.status,
      totalAmount: orderTable.totalAmount,
      version,
    })
    .from(orderTable)
    .where(eq(orderTable.id, seen.id))
    .for("no key update");
  if (order?.version !== seen.version) {
    return;
  }
  const refundedAmount = Math.min(refunded, order.totalAmount);
  const lostAmount = Math.min(lost, order.totalAmount - refundedAmount);
  const closes =
    order.status === "PAID" &&
    refundedAmount + lostAmount === order.totalAmount;
  await tx
    .update(orderTable)
    .set({
      refundedAmount,
      disputed,
      lostAmount,
      ...(closes && { status: "REFUNDED" as const, closedAt: now }),
    })
    .where(eq(orderTable.id, seen.id));
  if (!closes) {
    return { closes, restocked: {} };
  }
  const taken = await lockUnshipped(tx, seen.id);
  return {
    closes,
    restocked: await putBack(tx, seen.id, taken, organizationId),
  };
}

export async function recordLatePayment(
  tx: Tx,
  id: string,
  stripePaymentIntentId: string,
) {
  await tx
    .update(orderTable)
    .set({
      stripePaymentIntentId,
      paidAt: sql`coalesce(${orderTable.paidAt}, ${now})`,
    })
    .where(and(eq(orderTable.id, id), eq(orderTable.status, "CANCELLED")));
}
