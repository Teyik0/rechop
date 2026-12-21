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
  const refunded = await refundStripePayment(
    stripePaymentIntentId,
    `cancelled-${id}`,
  );
  if (refunded !== "succeeded" && refunded !== "pending") {
    return new RefundFailed();
  }
  await withTenant(organizationId, (tx) =>
    tx
      .update(orderTable)
      .set({ stripePaymentIntentId })
      .where(
        and(
          eq(orderTable.id, id),
          eq(orderTable.stripeSessionId, stripeSessionId),
          eq(orderTable.status, "CANCELLED"),
          isNull(orderTable.stripePaymentIntentId),
        ),
      ),
  );
  return null;
}
