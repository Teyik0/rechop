import type { Tx } from "@rechop/server/lib/db";
import { withTenant } from "@rechop/server/lib/db";
import { and, eq, inArray, isNull, ne, sql } from "drizzle-orm";

import { orderTable, paymentAccountTable } from "../../../../drizzle/schema";
import { PAYMENT_READS } from "../../orders/constants";
import { REPLACEABLE_STATUSES } from "../constants";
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

const isCurrent = isNull(paymentAccountTable.replacedAt);

const replaceable = inArray(paymentAccountTable.status, REPLACEABLE_STATUSES);

export async function addPaymentAccount(
  tx: Tx,
  stripeAccountId: string,
  { status, dueBy }: AccountState,
  replaces?: string,
) {
  if (replaces) {
    const replaced = await tx
      .update(paymentAccountTable)
      .set({ replacedAt: sql`now()` })
      .where(and(eq(paymentAccountTable.id, replaces), isCurrent, replaceable))
      .returning({ id: paymentAccountTable.id });
    if (replaced.length === 0) {
      return;
    }
  }
  const added = await tx
    .insert(paymentAccountTable)
    .values({ id: Bun.randomUUIDv7(), stripeAccountId, status, dueBy })
    .onConflictDoNothing()
    .returning({ id: paymentAccountTable.id });
  if (replaces && added.length === 0) {
    throw new Error("Stripe gave an account that is already known");
  }
}

const followed = (stripeAccountId: string) =>
  and(
    eq(paymentAccountTable.stripeAccountId, stripeAccountId),
    ne(paymentAccountTable.status, "DISCONNECTED"),
    isCurrent,
  );

const version = sql<string>`${paymentAccountTable}.xmin::text`;

async function readAccountVersion(tx: Tx, stripeAccountId: string) {
  const [seen] = await tx
    .select({
      version,
      status: paymentAccountTable.status,
      replacedAt: paymentAccountTable.replacedAt,
    })
    .from(paymentAccountTable)
    .where(eq(paymentAccountTable.stripeAccountId, stripeAccountId));
  return seen;
}

async function syncPaymentAccount(
  tx: Tx,
  stripeAccountId: string,
  { status, dueBy }: AccountState,
  seen: string,
) {
  const written = await tx
    .update(paymentAccountTable)
    .set({ status, dueBy })
    .where(and(followed(stripeAccountId), eq(version, seen)))
    .returning({ id: paymentAccountTable.id });
  return written.length > 0;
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

export const payeeOf = (
  organizationId: string,
  account: { id: string; stripeAccountId: string },
): Payee => ({
  organizationId,
  paymentAccountId: account.id,
  stripeAccountId: account.stripeAccountId,
});

export const ownAccount = async (tx: Tx) =>
  await tx.query.paymentAccount.findFirst({
    columns: { id: true, stripeAccountId: true, status: true, dueBy: true },
    where: { replacedAt: { isNull: true } },
  });

export const reachableAccounts = async (tx: Tx) =>
  await tx
    .select({
      paymentAccountId: paymentAccountTable.id,
      stripeAccountId: paymentAccountTable.stripeAccountId,
    })
    .from(paymentAccountTable)
    .where(ne(paymentAccountTable.status, "DISCONNECTED"));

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
  readsLeft = PAYMENT_READS,
): Promise<PaymentModel.status | undefined> {
  if (readsLeft === 0) {
    throw new Error("The payment account kept changing while Stripe was read");
  }
  const seen = await withTenant(organizationId, (tx) =>
    readAccountVersion(tx, stripeAccountId),
  );
  if (!seen || seen.replacedAt || seen.status === "DISCONNECTED") {
    return seen?.status;
  }
  const state = stateOf(await readStripeAccount(stripeAccountId));
  const written = await withTenant(organizationId, (tx) =>
    syncPaymentAccount(tx, stripeAccountId, state, seen.version),
  );
  return written
    ? state.status
    : await refreshPaymentAccount(
        organizationId,
        stripeAccountId,
        readsLeft - 1,
      );
}

export const shownAccount = ({
  status,
  dueBy,
}: PaymentModel.account): PaymentModel.account => ({ status, dueBy });
