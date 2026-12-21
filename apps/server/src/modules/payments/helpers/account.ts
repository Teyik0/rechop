import type { Tx } from "@rechop/server/lib/db";
import { withTenant } from "@rechop/server/lib/db";
import { and, asc, eq, lt, ne, sql } from "drizzle-orm";

import {
  memberTable,
  orderTable,
  organizationTable,
  paymentAccountTable,
  userTable,
} from "../../../../drizzle/schema";
import type * as PaymentModel from "../model";
import type { AccountState } from "./stripe";
import { readStripeAccount, stateOf } from "./stripe";

export interface Payee {
  organizationId: string;
  paymentAccountId: string;
  stripeAccountId: string;
}

export interface Owner {
  organizationId: string;
  role: string;
}

export async function addPaymentAccount(
  tx: Tx,
  stripeAccountId: string,
  { status, dueBy }: AccountState,
) {
  await tx
    .insert(paymentAccountTable)
    .values({ id: Bun.randomUUIDv7(), stripeAccountId, status, dueBy })
    .onConflictDoNothing();
}

async function startRead(tx: Tx, stripeAccountId: string) {
  const [started] = await tx
    .update(paymentAccountTable)
    .set({ reads: sql`${paymentAccountTable.reads} + 1` })
    .where(eq(paymentAccountTable.stripeAccountId, stripeAccountId))
    .returning({ read: paymentAccountTable.reads });
  return started?.read ?? 0;
}

async function syncPaymentAccount(
  tx: Tx,
  stripeAccountId: string,
  { status, dueBy }: AccountState,
  read: number,
) {
  await tx
    .update(paymentAccountTable)
    .set({ status, dueBy, syncedRead: read })
    .where(
      and(
        eq(paymentAccountTable.stripeAccountId, stripeAccountId),
        ne(paymentAccountTable.status, "DISCONNECTED"),
        lt(paymentAccountTable.syncedRead, read),
      ),
    );
}

export async function disconnectPaymentAccount(
  tx: Tx,
  stripeAccountId: string,
) {
  await tx
    .update(paymentAccountTable)
    .set({ status: "DISCONNECTED", dueBy: null })
    .where(eq(paymentAccountTable.stripeAccountId, stripeAccountId));
}

export async function openingOf(tx: Tx, organizationId: string) {
  const [opening] = await tx
    .select({ name: organizationTable.name, email: userTable.email })
    .from(organizationTable)
    .innerJoin(
      memberTable,
      and(
        eq(memberTable.organizationId, organizationTable.id),
        eq(memberTable.role, "owner"),
      ),
    )
    .innerJoin(userTable, eq(userTable.id, memberTable.userId))
    .where(eq(organizationTable.id, organizationId))
    .orderBy(asc(memberTable.createdAt), asc(memberTable.id))
    .limit(1);
  return opening;
}

export const ownAccount = async (tx: Tx) =>
  await tx.query.paymentAccount.findFirst({
    columns: { id: true, stripeAccountId: true, status: true, dueBy: true },
  });

export async function stillActive(tx: Tx, id: string) {
  const [account] = await tx
    .select({ status: paymentAccountTable.status })
    .from(paymentAccountTable)
    .where(eq(paymentAccountTable.id, id))
    .for("share");
  return account?.status === "ACTIVE";
}

export async function orderAccount(tx: Tx, orderId: string) {
  const [account] = await tx
    .select({
      id: paymentAccountTable.id,
      stripeAccountId: paymentAccountTable.stripeAccountId,
      status: paymentAccountTable.status,
    })
    .from(orderTable)
    .innerJoin(
      paymentAccountTable,
      eq(paymentAccountTable.id, orderTable.paymentAccountId),
    )
    .where(eq(orderTable.id, orderId));
  return account;
}

export async function refreshPaymentAccount(
  organizationId: string,
  stripeAccountId: string,
) {
  const read = await withTenant(organizationId, (tx) =>
    startRead(tx, stripeAccountId),
  );
  const state = stateOf(await readStripeAccount(stripeAccountId));
  await withTenant(organizationId, (tx) =>
    syncPaymentAccount(tx, stripeAccountId, state, read),
  );
}

export const shownAccount = ({
  status,
  dueBy,
}: PaymentModel.account): PaymentModel.account => ({ status, dueBy });
