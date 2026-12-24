import type { Tx } from "@rechop/server/lib/db";
import { customerTenants, db } from "@rechop/server/lib/db";
import { setTenant } from "@rechop/server/lib/db/tenant";
import { and, eq } from "drizzle-orm";
import { log } from "evlog";

import {
  customerTable,
  memberTable,
  orderTable,
  userTable,
} from "../../../../drizzle/schema";
import { CHECKOUT_HOLD_MS } from "../../orders/constants";

const IN_TEAM = {
  code: "ACCOUNT_IN_TEAM",
  message:
    "This account belongs to a team. Leave it in Settings > Team first; an only owner names another owner before leaving.",
};

const ORDER_AWAITING_PAYMENT = {
  code: "ORDER_AWAITING_PAYMENT",
  message: `An order of this account awaits its payment. Pay it, or try again once it expires, ${CHECKOUT_HOLD_MS / 60_000} minutes after it was placed.`,
};

const refusalOf = async (tx: Tx, userId: string) => {
  if (await tx.$count(memberTable, eq(memberTable.userId, userId))) {
    return IN_TEAM;
  }
  for (const organizationId of await customerTenants(tx, userId)) {
    // biome-ignore lint/performance/noAwaitInLoops: a transaction reads one merchant at a time
    await setTenant(tx, organizationId);
    const [sheet] = await tx
      .select({ id: customerTable.id })
      .from(customerTable)
      .where(eq(customerTable.userId, userId))
      .for("update");
    const awaiting =
      sheet &&
      (await tx.$count(
        orderTable,
        and(
          eq(orderTable.customerId, sheet.id),
          eq(orderTable.status, "PENDING"),
        ),
      ));
    if (awaiting) {
      return ORDER_AWAITING_PAYMENT;
    }
  }
};

export const deletionRefusal = (userId: string) =>
  db.transaction((tx) => refusalOf(tx, userId));

const erase = async (tx: Tx, userId: string) => {
  const deleted = await tx
    .delete(userTable)
    .where(eq(userTable.id, userId))
    .returning({ id: userTable.id });
  for (const { id } of deleted) {
    log.info({ action: "account_deleted", userId: id });
  }
};

export const removeAccount = (userId: string) =>
  db.transaction((tx) => erase(tx, userId));

export const deleteAccount = (userId: string) =>
  db.transaction(async (tx) => {
    const [account] = await tx
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.id, userId))
      .for("update");
    const refusal = account && (await refusalOf(tx, userId));
    if (account && !refusal) {
      await erase(tx, userId);
    }
    return refusal;
  });
