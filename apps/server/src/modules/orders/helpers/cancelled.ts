import { withTenant } from "@rechop/server/lib/db";
import { and, eq, isNull } from "drizzle-orm";

import { orderTable } from "../../../../drizzle/schema";
import { RefundFailed } from "../errors";
import { refundStripePayment } from "../stripe";

export async function refundCancelledPayment(
  organizationId: string,
  stripeSessionId: string,
  id: string,
  stripePaymentIntentId: string,
) {
  const claimed = await withTenant(organizationId, async (tx) => {
    const [row] = await tx
      .update(orderTable)
      .set({ stripePaymentIntentId })
      .where(
        and(
          eq(orderTable.id, id),
          eq(orderTable.stripeSessionId, stripeSessionId),
          eq(orderTable.status, "CANCELLED"),
          isNull(orderTable.stripePaymentIntentId),
        ),
      )
      .returning({ id: orderTable.id });
    return Boolean(row);
  });
  if (!claimed) {
    return;
  }
  const refunded = await refundStripePayment(stripePaymentIntentId);
  if (refunded === "succeeded" || refunded === "pending") {
    return;
  }
  await withTenant(organizationId, (tx) =>
    tx
      .update(orderTable)
      .set({ stripePaymentIntentId: null })
      .where(
        and(
          eq(orderTable.id, id),
          eq(orderTable.status, "CANCELLED"),
          eq(orderTable.stripePaymentIntentId, stripePaymentIntentId),
        ),
      ),
  );
  return new RefundFailed();
}

