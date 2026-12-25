import type { Tx } from "@rechop/server/lib/db";
import { db } from "@rechop/server/lib/db";
import { hasAdminRole, isActive } from "@rechop/server/plugins/auth.plugin";
import { EmptyFilter, sql } from "drizzle-orm";

import type * as PlatformModel from "../model";

const latest = (dates: (Date | null)[]) =>
  dates.reduce(
    (last, date) => (date && (!last || date > last) ? date : last),
    null,
  );

export async function readUsers(
  id?: string,
  reader: Pick<Tx, "query"> = db,
): Promise<Omit<PlatformModel.userSheet, "onlyOwnerOf">[]> {
  const rows = await reader.query.user.findMany({
    where: {
      id: id ?? EmptyFilter,
      OR: [
        { fromDashboard: true },
        {
          RAW: ({ role }) => sql`'admin' = any(string_to_array(${role}, ','))`,
        },
        { members: true },
      ],
    },
    with: {
      members: {
        columns: { role: true, lastActiveAt: true },
        with: { organization: { columns: { id: true, name: true } } },
        orderBy: { createdAt: "asc", id: "asc" },
      },
      sessions: {
        columns: { updatedAt: true },
        orderBy: { updatedAt: "desc" },
        limit: 1,
      },
    },
    orderBy: { createdAt: "desc", id: "asc" },
  });
  return rows.map((row) => ({
    user: {
      id: row.id,
      name: row.name,
      email: row.email,
      emailVerified: row.emailVerified,
      twoFactorEnabled: row.twoFactorEnabled,
      admin: hasAdminRole(row),
      blocked: !isActive(row),
      organizations: row.members.map(({ organization, role }) => ({
        ...organization,
        role,
      })),
      lastSeenAt: latest([
        ...row.sessions.map(({ updatedAt }) => updatedAt),
        ...row.members.map(({ lastActiveAt }) => lastActiveAt),
      ]),
      createdAt: row.createdAt,
    },
    blockReason: isActive(row) ? null : row.banReason,
    fromDashboard: row.fromDashboard,
    lastLoginMethod: row.lastLoginMethod,
  }));
}

export const onlyOwnerOf = async (userId: string) => {
  const organizations = await db.query.organization.findMany({
    columns: { name: true },
    where: {
      members: { userId, role: "owner" },
      NOT: {
        members: {
          role: "owner",
          userId: { ne: userId },
          user: { OR: [{ banned: false }, { banned: { isNull: true } }] },
        },
      },
    },
    orderBy: { name: "asc", id: "asc" },
  });
  return organizations.map(({ name }) => name);
};
