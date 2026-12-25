import type { Tx } from "@rechop/server/lib/db";
import { and, eq, gt, inArray, isNull, notExists, or, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  customerTable,
  orderTable,
  userTable,
  withdrawalTable,
} from "../../../../drizzle/schema";
import type { languageCode } from "../../locales/model";
import { everPaid, keptAmount } from "../../orders/helpers/sales";
import { receiptHeld, receiptMissing } from "../../orders/helpers/unsent";
import { SHOP_TIME_ZONE } from "../../orders/model";
import { REFUND_DAYS } from "../constants";
import type * as WithdrawalModel from "../model";

const settledOrder = (withdrawal: typeof withdrawalTable) =>
  new QueryBuilder()
    .select({ id: orderTable.id })
    .from(orderTable)
    .where(and(eq(orderTable.id, withdrawal.orderId), sql`${keptAmount} = 0`));

export const shownWithdrawal = {
  columns: {
    organizationId: false as const,
    locale: false as const,
    receiptEmailAt: false as const,
  },
  extras: {
    refundBy: (withdrawal: typeof withdrawalTable) =>
      sql`(((${withdrawal.receivedAt} at time zone ${SHOP_TIME_ZONE})::date + ${REFUND_DAYS + 1}::int)::timestamp at time zone ${SHOP_TIME_ZONE} - interval '1 millisecond')`.mapWith(
        withdrawalTable.receivedAt,
      ),
    open: (withdrawal: typeof withdrawalTable) =>
      sql<boolean>`(${withdrawal.handledAt} is null and ${notExists(settledOrder(withdrawal))})`,
    notEmailed: receiptMissing,
  },
};

export const toRefund = and(
  gt(keptAmount, 0),
  inArray(
    orderTable.id,
    new QueryBuilder()
      .select({ id: withdrawalTable.orderId })
      .from(withdrawalTable)
      .where(isNull(withdrawalTable.handledAt)),
  ),
);

const paidOrderOf = (
  tx: Tx,
  {
    email,
    orderNumber,
    storeId,
  }: { email: string; orderNumber: number; storeId: string },
) =>
  tx
    .select({ id: orderTable.id })
    .from(orderTable)
    .where(
      and(
        eq(orderTable.storeId, storeId),
        eq(orderTable.number, orderNumber),
        everPaid,
        or(
          eq(sql`lower(${orderTable.buyerEmail})`, email),
          inArray(
            orderTable.customerId,
            tx
              .select({ id: customerTable.id })
              .from(customerTable)
              .innerJoin(userTable, eq(userTable.id, customerTable.userId))
              .where(eq(userTable.email, email)),
          ),
        ),
      ),
    );

const UNSHOWN = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu;

const cleaned = (text: string) =>
  text
    .split("\n")
    .map((line) => line.replace(UNSHOWN, " ").trimEnd())
    .join("\n")
    .trim();

export async function recordWithdrawal(
  tx: Tx,
  {
    locale,
    orderNumber,
    storeId,
    ...typed
  }: WithdrawalModel.declareBody & { locale: languageCode; storeId: string },
) {
  const { email } = typed;
  const [order] = await paidOrderOf(tx, { email, orderNumber, storeId }).for(
    "no key update",
  );
  if (!order) {
    return;
  }
  const name = typed.name.replace(UNSHOWN, " ").trim();
  const items = cleaned(typed.items ?? "") || null;
  const id = Bun.randomUUIDv5(JSON.stringify([email, name, items]), order.id);
  await tx
    .insert(withdrawalTable)
    .values({
      id,
      orderId: order.id,
      name,
      email,
      items,
      locale,
      receivedAt: sql`clock_timestamp()`,
    })
    .onConflictDoNothing();
  const [recorded] = await tx
    .select({
      held: receiptHeld,
      id: withdrawalTable.id,
      receiptEmailAt: withdrawalTable.receiptEmailAt,
      receivedAt: withdrawalTable.receivedAt,
    })
    .from(withdrawalTable)
    .where(eq(withdrawalTable.id, id));
  return recorded;
}
