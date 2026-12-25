import type { Tx } from "@rechop/server/lib/db";
import { db } from "@rechop/server/lib/db";
import { hasAdminRole, isActive } from "@rechop/server/plugins/auth.plugin";
import { and, asc, EmptyFilter, eq, sql } from "drizzle-orm";

import type { userTable } from "../../../../drizzle/schema";
import { invitationTable, organizationTable } from "../../../../drizzle/schema";
import type * as PlatformModel from "../model";

const rechopTeam = {
  RAW: ({ role }: Pick<typeof userTable, "role">) =>
    sql`'admin' = any(string_to_array(${role}, ','))`,
};

const latest = (dates: (Date | null)[]) =>
  dates.reduce(
    (last, date) => (date && (!last || date > last) ? date : last),
    null,
  );

export async function readUsers(
  id?: string,
  reader: Pick<Tx, "query"> = db,
): Promise<
  Pick<
    PlatformModel.userSheet,
    "blockReason" | "fromDashboard" | "lastLoginMethod" | "user"
  >[]
> {
  const rows = await reader.query.user.findMany({
    where: {
      id: id ?? EmptyFilter,
      OR: [{ fromDashboard: true }, rechopTeam, { members: true }],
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

export const rechopEmails = async () => {
  const admins = await db.query.user.findMany({
    columns: { email: true },
    where: rechopTeam,
  });
  return new Set(admins.map(({ email }) => email));
};

export const ownedBy = async (userId: string) => {
  const owned = await db.query.organization.findMany({
    columns: { id: true, name: true },
    where: { members: { userId, role: "owner" } },
    with: {
      members: {
        columns: {},
        where: { role: "owner", userId: { ne: userId } },
        with: { user: { columns: { banned: true, banExpires: true } } },
      },
    },
    orderBy: { name: "asc", id: "asc" },
  });
  return {
    onlyOwnerOf: owned
      .filter(({ members }) => !members.some(({ user }) => isActive(user)))
      .map(({ name }) => name),
    lastOwnerOf: owned
      .filter(({ members }) => members.length === 0)
      .map(({ id }) => id),
  };
};

export const invitationsTo = (email: string) =>
  db
    .select({
      id: invitationTable.id,
      organization: {
        id: organizationTable.id,
        name: organizationTable.name,
      },
      role: invitationTable.role,
      expiresAt: invitationTable.expiresAt,
    })
    .from(invitationTable)
    .innerJoin(
      organizationTable,
      eq(organizationTable.id, invitationTable.organizationId),
    )
    .where(
      and(
        eq(invitationTable.email, email),
        eq(invitationTable.status, "pending"),
      ),
    )
    .orderBy(asc(organizationTable.name), asc(organizationTable.id));

export const joinableBy = ({
  admin,
  blocked,
  email,
  id,
}: PlatformModel.user) =>
  admin || blocked
    ? []
    : db.query.organization.findMany({
        columns: { id: true, name: true },
        where: {
          NOT: {
            OR: [
              { members: { userId: id } },
              { invitations: { email, status: "pending" } },
            ],
          },
        },
        orderBy: { name: "asc", id: "asc" },
      });
