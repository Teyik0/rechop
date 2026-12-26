import { and, eq, sql } from "drizzle-orm";

import { orderTable, paymentAccountTable } from "../../../../drizzle/schema";
import type { Payee } from "../../payments/helpers/account";
import { PLANS } from "../../subscriptions/constants";
import type { plan } from "../../subscriptions/model";

export const applicationFeeOf = (totalAmount: number, on: plan) =>
  Math.round((totalAmount * PLANS[on].feeBps) / 10_000);

export const payeeColumns = {
  paymentAccountId: paymentAccountTable.id,
  stripeAccountId: paymentAccountTable.stripeAccountId,
  disconnected: sql<boolean>`${paymentAccountTable.status} = 'DISCONNECTED'`,
};

export const accountOf = ({
  stripeAccountId,
}: Pick<Payee, "stripeAccountId">) => ({
  stripeAccount: stripeAccountId,
});

export const pendingOf = (
  { paymentAccountId }: Pick<Payee, "paymentAccountId">,
  where: { id?: string; stripeSessionId?: string },
) =>
  and(
    eq(orderTable.paymentAccountId, paymentAccountId),
    eq(orderTable.status, "PENDING"),
    where.id ? eq(orderTable.id, where.id) : undefined,
    where.stripeSessionId
      ? eq(orderTable.stripeSessionId, where.stripeSessionId)
      : undefined,
  );
