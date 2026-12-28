import type { Tx } from "@rechop/server/lib/db";
import { and, eq, inArray, not, sql } from "drizzle-orm";

import {
  storeDomainTable,
  storeLocaleTable,
  storeTable,
} from "../../../../drizzle/schema";
import type { languageCode } from "../../locales/model";

export const contactOf = (
  store: Pick<typeof storeTable.$inferSelect, "contactEmail">,
  contactEmail: string | null | undefined,
) => (contactEmail === undefined ? store.contactEmail : contactEmail);

export async function writeStore(
  tx: Pick<Tx, "update">,
  storeId: string,
  values: Pick<
    typeof storeTable.$inferInsert,
    | "name"
    | "contactEmail"
    | "priceListId"
    | "currency"
    | "assortment"
    | "stockPoolId"
  >,
  changed: boolean,
) {
  if (changed) {
    await tx
      .update(storeTable)
      .set({ ...values, version: sql`${storeTable.version} + 1` })
      .where(eq(storeTable.id, storeId));
  }
}

export async function addDomains(
  tx: Tx,
  storeId: string,
  hosts: readonly string[],
) {
  if (hosts.length === 0) {
    return [];
  }
  const present = new Set(
    (
      await tx
        .select({ host: storeDomainTable.host })
        .from(storeDomainTable)
        .where(
          and(
            eq(storeDomainTable.storeId, storeId),
            inArray(storeDomainTable.host, hosts),
          ),
        )
    ).map(({ host }) => host),
  );
  const added = hosts.filter((host) => !present.has(host));
  if (added.length === 0) {
    return [];
  }
  await tx
    .insert(storeDomainTable)
    .values(added.map((host) => ({ host, storeId })));
  return added;
}

export async function removeDomains(
  tx: Tx,
  storeId: string,
  hosts: readonly string[],
) {
  if (hosts.length === 0) {
    return [];
  }
  return (
    await tx
      .delete(storeDomainTable)
      .where(
        and(
          eq(storeDomainTable.storeId, storeId),
          inArray(storeDomainTable.host, hosts),
        ),
      )
      .returning({ host: storeDomainTable.host })
  ).map(({ host }) => host);
}

export async function setDefaultLocale(
  tx: Tx,
  storeId: string,
  locale: languageCode,
) {
  await tx
    .update(storeLocaleTable)
    .set({ isDefault: false })
    .where(
      and(
        eq(storeLocaleTable.storeId, storeId),
        eq(storeLocaleTable.isDefault, true),
        not(eq(storeLocaleTable.locale, locale)),
      ),
    );
  await tx
    .update(storeLocaleTable)
    .set({ isDefault: true })
    .where(
      and(
        eq(storeLocaleTable.storeId, storeId),
        eq(storeLocaleTable.locale, locale),
      ),
    );
}
