import { withTenant } from "@rechop/server/lib/db";
import { and, eq, isNull } from "drizzle-orm";

import { orderTable } from "../../../../drizzle/schema";
import type { Payee } from "../../payments/helpers/account";
import { orderAccount } from "../../payments/helpers/account";
import { RefundFailed } from "../errors";
import { refundStripePayment } from "../stripe";
import { accountOf } from "./payee";

export async function refundCancelledPayment(
  payee: Payee,
  {
    id,
    stripeSessionId,
    stripePaymentIntentId,
  }: { id: string; stripePaymentIntentId: string; stripeSessionId: string },
) {
  const { organizationId } = payee;
  const account = await withTenant(organizationId, (tx) =>
    orderAccount(tx, id),
  );
  if (account?.status === "DISCONNECTED") {
    return null;
  }
  const refunded = await refundStripePayment(
    stripePaymentIntentId,
    accountOf(payee),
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
