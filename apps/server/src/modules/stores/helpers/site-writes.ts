import type { Tx } from "@rechop/server/lib/db";
import { pgArray } from "@rechop/server/lib/db";
import { and, eq, inArray, sql } from "drizzle-orm";

import { storeSiteTable } from "../../../../drizzle/schema";
import type { References } from "../../shared";
import { planSites } from "./sites";

const heldSites = async (tx: Tx, storeId: string) =>
  (
    await tx
      .select({ host: storeSiteTable.host })
      .from(storeSiteTable)
      .where(eq(storeSiteTable.storeId, storeId))
  ).map(({ host }) => host);

const servedHosts = async (tx: Tx, hosts: readonly string[]) =>
  hosts.length === 0
    ? []
    : (
        await tx.execute<{ host: string }>(
          sql`select requested as host from unnest(${pgArray(hosts)}::text[]) requested where exists (select from host_store(requested))`,
        )
      ).map(({ host }) => host);

export const planStoreSites = async (
  tx: Tx,
  storeId: string,
  sites: References,
) =>
  planSites(
    await heldSites(tx, storeId),
    sites,
    await servedHosts(tx, sites.add ?? []),
  );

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
  const claim = and(
    eq(storeSiteTable.storeId, storeId),
    eq(storeSiteTable.host, host),
  );
  const [claimed] = await tx
    .select({ verifiedAt: storeSiteTable.verifiedAt })
    .from(storeSiteTable)
    .where(claim)
    .for("no key update");
  if (!claimed) {
    return;
  }
  if (claimed.verifiedAt) {
    return [];
  }
  const released = await tx.execute<{ storeId: string }>(
    sql`select * from release_site(${host}, ${storeId})`,
  );
  await tx
    .update(storeSiteTable)
    .set({ verifiedAt: sql`now()`, checkedAt: sql`now()` })
    .where(claim);
  return released.map((row) => row.storeId);
}

export async function recheckSite(
  tx: Tx,
  { host, storeId }: { host: string; storeId: string },
  { found, readAt }: { found: boolean; readAt: Date },
) {
  const written = await tx
    .update(storeSiteTable)
    .set(
      found ? { checkedAt: sql`now()` } : { verifiedAt: null, checkedAt: null },
    )
    .where(
      and(
        eq(storeSiteTable.storeId, storeId),
        eq(storeSiteTable.host, host),
        eq(storeSiteTable.checkedAt, readAt),
      ),
    )
    .returning({ host: storeSiteTable.host });
  return written.length > 0;
}
