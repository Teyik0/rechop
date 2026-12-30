import type { Tx } from "@rechop/server/lib/db";
import { db } from "@rechop/server/lib/db";
import { eq } from "drizzle-orm";
import { log } from "evlog";

import { memberTable, userTable } from "../../../../drizzle/schema";

const IN_TEAM = {
  code: "ACCOUNT_IN_TEAM",
  message:
    "This account belongs to a team. Leave it in Settings > Team first; an only owner names another owner before leaving.",
};

const refusalOf = async (tx: Tx, userId: string) =>
  (await tx.$count(memberTable, eq(memberTable.userId, userId)))
    ? IN_TEAM
    : undefined;

export const deletionRefusal = (userId: string) =>
  db.transaction((tx) => refusalOf(tx, userId));

export const deleteAccount = (userId: string) =>
  db.transaction(async (tx) => {
    const [account] = await tx
      .select({ id: userTable.id })
      .from(userTable)
      .where(eq(userTable.id, userId))
      .for("update");
    const refusal = account && (await refusalOf(tx, userId));
    if (account && !refusal) {
      await tx.delete(userTable).where(eq(userTable.id, userId));
      log.info({ action: "account_deleted", userId });
    }
    return refusal;
  });
