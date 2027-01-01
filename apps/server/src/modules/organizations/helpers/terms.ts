import type { Tx } from "@rechop/server/lib/db";
import { and, desc, eq } from "drizzle-orm";

import { memberTable, termsAcceptanceTable } from "../../../../drizzle/schema";

export const latestAcceptance = async (tx: Tx) => {
  const [accepted] = await tx
    .select({
      version: termsAcceptanceTable.version,
      acceptedAt: termsAcceptanceTable.acceptedAt,
    })
    .from(termsAcceptanceTable)
    .orderBy(desc(termsAcceptanceTable.version))
    .limit(1);
  return accepted;
};

export const recordAcceptance = (tx: Tx, userId: string, version: number) =>
  tx
    .insert(termsAcceptanceTable)
    .values({ id: Bun.randomUUIDv7(), userId, version })
    .onConflictDoNothing({
      target: [
        termsAcceptanceTable.organizationId,
        termsAcceptanceTable.version,
      ],
    });

export const isOwner = async (
  tx: Tx,
  organizationId: string,
  userId: string,
) => {
  const [owner] = await tx
    .select({ id: memberTable.id })
    .from(memberTable)
    .where(
      and(
        eq(memberTable.organizationId, organizationId),
        eq(memberTable.userId, userId),
        eq(memberTable.role, "owner"),
      ),
    )
    .for("share");
  return Boolean(owner);
};

export const acceptedBy = (tx: Tx, userId: string) =>
  tx
    .select({
      version: termsAcceptanceTable.version,
      acceptedAt: termsAcceptanceTable.acceptedAt,
    })
    .from(termsAcceptanceTable)
    .where(eq(termsAcceptanceTable.userId, userId))
    .orderBy(termsAcceptanceTable.acceptedAt);
