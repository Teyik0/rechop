import { and, eq, sql } from "drizzle-orm";

import { orderTable, paymentAccountTable } from "../../../../drizzle/schema";
import type { Payee } from "../../payments/helpers/account";
import { APPLICATION_FEE_BPS } from "../constants";

export const applicationFeeOf = (totalAmount: number) =>
  Math.round((totalAmount * APPLICATION_FEE_BPS) / 10_000);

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
