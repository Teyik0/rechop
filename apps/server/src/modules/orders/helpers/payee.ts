import { and, eq } from "drizzle-orm";

import { orderTable } from "../../../../drizzle/schema";
import type { Payee } from "../../payments/helpers/account";
import { APPLICATION_FEE_BPS } from "../constants";

export const applicationFeeOf = (totalAmount: number) =>
  Math.round((totalAmount * APPLICATION_FEE_BPS) / 10_000);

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
