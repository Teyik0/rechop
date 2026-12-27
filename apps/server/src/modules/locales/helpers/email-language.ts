import { languageOf } from "@rechop/emails/src/_components/brand";
import type { Tx } from "@rechop/server/lib/db";
import { db, withTenant } from "@rechop/server/lib/db";
import { asc, eq } from "drizzle-orm";

import { localeTable, memberTable } from "../../../../drizzle/schema";

export const emailLanguage = async (tx: Pick<Tx, "select">) => {
  const [main] = await tx
    .select({ code: localeTable.code })
    .from(localeTable)
    .where(eq(localeTable.isDefault, true));
  return languageOf(main?.code);
};

export const teamLanguage = (organizationId: string) =>
  withTenant(organizationId, emailLanguage);

export const memberLanguage = async (userId: string) => {
  const [first] = await db
    .select({ organizationId: memberTable.organizationId })
    .from(memberTable)
    .where(eq(memberTable.userId, userId))
    .orderBy(asc(memberTable.createdAt), asc(memberTable.id))
    .limit(1);
  return first ? await teamLanguage(first.organizationId) : languageOf();
};
