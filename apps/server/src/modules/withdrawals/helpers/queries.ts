import type { Tx } from "@rechop/server/lib/db";
import {
  and,
  asc,
  eq,
  gt,
  inArray,
  isNull,
  notExists,
  or,
  sql,
} from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  customerTable,
  orderItemTable,
  orderTable,
  userTable,
  withdrawalItemTable,
  withdrawalTable,
} from "../../../../drizzle/schema";
import type { languageCode } from "../../locales/model";
import { everPaid, keptAmount } from "../../orders/helpers/sales";
import { receiptHeld, receiptMissing } from "../../orders/helpers/unsent";
import { SHOP_TIME_ZONE } from "../../orders/model";
import { REFUND_DAYS } from "../constants";
import { WithdrawalItemNotFound, WithdrawalOrderNotFound } from "../errors";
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
  with: {
    items: {
      columns: { orderItemId: true as const, quantity: true as const },
      orderBy: { orderItemId: "asc" as const },
    },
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
    .select({
      id: orderTable.id,
      emailLock: sql`pg_advisory_xact_lock(hashtextextended(${email}, 0))::text`,
    })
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
              .where(eq(userTable.email, email))
              .unionAll(
                tx
                  .select({ id: customerTable.id })
                  .from(customerTable)
                  .where(eq(customerTable.email, email)),
              ),
          ),
        ),
      ),
    );

const UNSHOWN = /[\p{Cc}\u202A-\u202E\u2066-\u2069]/gu;

type Items = NonNullable<WithdrawalModel.declareBody["items"]>;

const pickItems = async (tx: Tx, orderId: string, items: Items) => {
  const lines = await tx
    .select({ id: orderItemTable.id, quantity: orderItemTable.quantity })
    .from(orderItemTable)
    .where(
      and(eq(orderItemTable.orderId, orderId), isNull(orderItemTable.parentId)),
    )
    .orderBy(asc(orderItemTable.id));
  const wanted = new Map<string, number>();
  for (const { orderItemId, quantity } of items) {
    wanted.set(orderItemId, (wanted.get(orderItemId) ?? 0) + quantity);
  }
  const ordered = new Map(lines.map(({ id, quantity }) => [id, quantity]));
  const unknown = [...wanted].flatMap(([id, quantity]) =>
    quantity > (ordered.get(id) ?? 0) ? [id] : [],
  );
  if (unknown.length) {
    return new WithdrawalItemNotFound(unknown);
  }
  return lines.every(({ id, quantity }) => wanted.get(id) === quantity)
    ? []
    : lines.flatMap(({ id }) => {
        const quantity = wanted.get(id);
        return quantity ? [{ orderItemId: id, quantity }] : [];
      });
};

export async function recordWithdrawal(
  tx: Tx,
  {
    email,
    items: asked = [],
    locale,
    orderNumber,
    storeId,
    ...typed
  }: WithdrawalModel.declareBody & { locale: languageCode; storeId: string },
) {
  const [order] = await paidOrderOf(tx, { email, orderNumber, storeId });
  if (!order) {
    return new WithdrawalOrderNotFound();
  }
  const orderId = order.id;
  const items = asked.length ? await pickItems(tx, orderId, asked) : [];
  if (items instanceof Error) {
    return items;
  }
  const name = typed.name.replace(UNSHOWN, " ").trim();
  const id = Bun.randomUUIDv5(
    JSON.stringify([
      email,
      name,
      items.map(({ orderItemId, quantity }) => [orderItemId, quantity]),
    ]),
    orderId,
  );
  await tx
    .insert(withdrawalTable)
    .values({
      id,
      orderId,
      name,
      email,
      locale,
      receivedAt: sql`clock_timestamp()`,
    })
    .onConflictDoNothing();
  if (items.length) {
    await tx
      .insert(withdrawalItemTable)
      .values(items.map((item) => ({ ...item, orderId, withdrawalId: id })))
      .onConflictDoNothing();
  }
  const [recorded] = await tx
    .select({
      held: receiptHeld,
      id: withdrawalTable.id,
      receiptEmailAt: withdrawalTable.receiptEmailAt,
      receivedAt: withdrawalTable.receivedAt,
    })
    .from(withdrawalTable)
    .where(eq(withdrawalTable.id, id));
  return recorded as NonNullable<typeof recorded>;
}
