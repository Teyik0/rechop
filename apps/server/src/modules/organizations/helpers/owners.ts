import { db } from "@rechop/server/lib/db";
import { and, eq, inArray, sql } from "drizzle-orm";

import { memberTable, organizationTable } from "../../../../drizzle/schema";

export const organizationOnlyOwnedBy = async (userId: string) => {
  const [owned] = await db
    .select({ name: organizationTable.name })
    .from(memberTable)
    .innerJoin(
      organizationTable,
      eq(organizationTable.id, memberTable.organizationId),
    )
    .where(
      and(
        eq(memberTable.role, "owner"),
        inArray(
          memberTable.organizationId,
          db
            .select({ id: memberTable.organizationId })
            .from(memberTable)
            .where(eq(memberTable.userId, userId)),
        ),
      ),
    )
    .groupBy(organizationTable.id, organizationTable.name)
    .having(sql`bool_and(${memberTable.userId} = ${userId})`)
    .limit(1);
  return owned?.name;
};
