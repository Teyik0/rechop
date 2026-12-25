import { db } from "@rechop/server/lib/db";
import { asc, eq } from "drizzle-orm";

import { memberTable, userTable } from "../../../../drizzle/schema";

export const teamMembers = async (organizationId: string) => {
  const members = await db
    .select({
      id: memberTable.id,
      userId: userTable.id,
      name: userTable.name,
      email: userTable.email,
      image: userTable.image,
      role: memberTable.role,
      twoFactorEnabled: userTable.twoFactorEnabled,
      lastActiveAt: memberTable.lastActiveAt,
    })
    .from(memberTable)
    .innerJoin(userTable, eq(userTable.id, memberTable.userId))
    .where(eq(memberTable.organizationId, organizationId))
    .orderBy(
      asc(memberTable.role),
      asc(memberTable.createdAt),
      asc(memberTable.id),
    );
  return members.map((member) => ({
    ...member,
    twoFactorEnabled: member.twoFactorEnabled === true,
  }));
};
