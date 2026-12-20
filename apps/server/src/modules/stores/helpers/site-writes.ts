import type { Tx } from "@rechop/server/lib/db";
import { and, eq, inArray, isNull, sql } from "drizzle-orm";

import { storeSiteTable } from "../../../../drizzle/schema";

export const heldSites = async (tx: Tx, storeId: string) =>
  (
    await tx
      .select({ host: storeSiteTable.host })
      .from(storeSiteTable)
      .where(eq(storeSiteTable.storeId, storeId))
  ).map(({ host }) => host);

export async function claimSites(
  tx: Tx,
  storeId: string,
  hosts: readonly string[],
) {
  if (hosts.length > 0) {
    await tx
      .insert(storeSiteTable)
      .values(hosts.map((host) => ({ storeId, host })))
      .onConflictDoNothing({
        target: [storeSiteTable.storeId, storeSiteTable.host],
      });
  }
}

export async function removeSites(
  tx: Tx,
  storeId: string,
  hosts: readonly string[],
) {
  if (hosts.length > 0) {
    await tx
      .delete(storeSiteTable)
      .where(
        and(
          eq(storeSiteTable.storeId, storeId),
          inArray(storeSiteTable.host, hosts),
        ),
      );
  }
}

export async function proveSite(tx: Tx, storeId: string, host: string) {
  const released = await tx.execute<{ storeId: string }>(
    sql`select * from release_site(${host}, ${storeId})`,
  );
  const [proven] = await tx
    .update(storeSiteTable)
    .set({ verifiedAt: sql`now()` })
    .where(
      and(
        eq(storeSiteTable.storeId, storeId),
        eq(storeSiteTable.host, host),
        isNull(storeSiteTable.verifiedAt),
      ),
    )
    .returning({ host: storeSiteTable.host });
  return proven && { released: released.map((row) => row.storeId) };
}
