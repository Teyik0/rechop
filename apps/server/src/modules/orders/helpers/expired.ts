import type { Tx } from "@rechop/server/lib/db";
import type { SQL } from "drizzle-orm";
import { and, eq, lt, sql } from "drizzle-orm";

import { orderTable, paymentAccountTable } from "../../../../drizzle/schema";
import { STALE_BATCH } from "../constants";

export const expiredOrders = (
  tx: Tx,
  among: SQL | undefined,
  ...orderBy: SQL[]
) =>
  tx
    .select({
      id: orderTable.id,
      expiresAt: orderTable.expiresAt,
      sessionId: orderTable.stripeSessionId,
      paymentAccountId: paymentAccountTable.id,
      stripeAccountId: paymentAccountTable.stripeAccountId,
      disconnected: sql<boolean>`${paymentAccountTable.status} = 'DISCONNECTED'`,
    })
    .from(orderTable)
    .innerJoin(
      paymentAccountTable,
      eq(paymentAccountTable.id, orderTable.paymentAccountId),
    )
    .where(
      and(
        eq(orderTable.status, "PENDING"),
        lt(orderTable.expiresAt, sql`now()`),
        among,
      ),
    )
    .orderBy(...orderBy)
    .limit(STALE_BATCH);

export type ExpiredOrder = Awaited<ReturnType<typeof expiredOrders>>[number];

export const expiredAfter = ({
  expiresAt,
  id,
}: Pick<ExpiredOrder, "expiresAt" | "id">) =>
  sql`(${orderTable.expiresAt}, ${orderTable.id}) > (${expiresAt.toISOString()}::timestamptz, ${id}::uuid)`;
