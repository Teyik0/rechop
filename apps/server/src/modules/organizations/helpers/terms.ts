import type { Tx } from "@rechop/server/lib/db";
import { desc } from "drizzle-orm";

import { termsAcceptanceTable } from "../../../../drizzle/schema";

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
