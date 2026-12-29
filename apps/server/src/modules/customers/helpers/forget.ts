import type { Tx } from "@rechop/server/lib/db";
import { and, asc, desc, eq, isNull, or, sql } from "drizzle-orm";

import {
  customerSessionTable,
  customerTable,
  orderTable,
  storeLocaleTable,
  storeTable,
} from "../../../../drizzle/schema";
import type { languageCode } from "../../locales/model";
import { senderOf } from "../../orders/helpers/notify";

export async function heldForForget(tx: Tx, id: string) {
  const [sheet] = await tx
    .select({
      email: customerTable.email,
      ownAccount: sql<boolean>`${customerTable.userId} is not null`,
    })
    .from(customerTable)
    .where(eq(customerTable.id, id))
    .for("update");
  return sheet;
}

const sameEmail = (column: typeof orderTable.buyerEmail, email: string) =>
  sql`lower(${column}) = lower(${email})`;

export const awaitingPayment = async (tx: Tx, id: string, email: string) =>
  (
    await tx
      .select({ number: orderTable.number })
      .from(orderTable)
      .where(
        and(
          eq(orderTable.status, "PENDING"),
          or(
            eq(orderTable.customerId, id),
            and(
              isNull(orderTable.customerId),
              sameEmail(orderTable.buyerEmail, email),
            ),
          ),
        ),
      )
      .orderBy(asc(orderTable.number))
  ).map(({ number }) => number);

async function lastStoreOf(tx: Tx, customerId: string) {
  const [ordered] = await tx
    .select({ storeId: orderTable.storeId, locale: orderTable.locale })
    .from(orderTable)
    .where(eq(orderTable.customerId, customerId))
    .orderBy(desc(orderTable.createdAt))
    .limit(1);
  if (ordered) {
    return ordered;
  }
  const [visited] = await tx
    .select({ storeId: customerSessionTable.storeId })
    .from(customerSessionTable)
    .where(eq(customerSessionTable.customerId, customerId))
    .orderBy(desc(customerSessionTable.lastSeenAt))
    .limit(1);
  if (visited) {
    return visited;
  }
  const [first] = await tx
    .select({ storeId: storeTable.id })
    .from(storeTable)
    .orderBy(asc(storeTable.createdAt), asc(storeTable.id))
    .limit(1);
  return first;
}

export async function noticeOf(tx: Tx, customerId: string) {
  const store = await lastStoreOf(tx, customerId);
  if (!store) {
    return;
  }
  const wanted = "locale" in store ? store.locale : null;
  const [served] = await tx
    .select({ locale: storeLocaleTable.locale })
    .from(storeLocaleTable)
    .where(eq(storeLocaleTable.storeId, store.storeId))
    .orderBy(
      desc(sql`${storeLocaleTable.locale} = ${wanted}`),
      desc(storeLocaleTable.isDefault),
    )
    .limit(1);
  const from = await senderOf(tx, store.storeId);
  return (
    from && { from, locale: (served?.locale ?? wanted ?? "en") as languageCode }
  );
}
