import type { Tx } from "@rechop/server/lib/db";
import { shopMcpResource } from "@rechop/server/lib/hosts/origins";
import { IDENTITY_SCOPES, SHOP_SCOPES } from "@rechop/server/lib/scopes";
import { and, eq, inArray, not } from "drizzle-orm";

import type { storeTable } from "../../../../drizzle/schema";
import {
  oauthResourceTable,
  storeDomainTable,
  storeLocaleTable,
} from "../../../../drizzle/schema";
import type { languageCode } from "../../locales/model";
import { lockPool } from "../../locations/helpers/queries";
import { lockPriceLists } from "../../price-lists/helpers/queries";

type Sold = Pick<
  typeof storeTable.$inferSelect,
  "assortment" | "currency" | "name" | "priceListId" | "stockPoolId"
>;

export async function lockSources(
  tx: Tx,
  { priceListId, stockPoolId }: Partial<Sold>,
) {
  const unknown =
    priceListId &&
    (await lockPriceLists(tx, [priceListId], { field: "priceListId" }));
  if (unknown) {
    return unknown;
  }
  const pool = stockPoolId && (await lockPool(tx, stockPoolId));
  return pool instanceof Error ? pool : undefined;
}

export function editedStore(store: Sold, edits: Partial<Sold>) {
  const next: Sold = {
    name: edits.name ?? store.name,
    priceListId: edits.priceListId ?? store.priceListId,
    currency: edits.currency ?? store.currency,
    assortment: edits.assortment ?? store.assortment,
    stockPoolId: edits.stockPoolId ?? store.stockPoolId,
  };
  const keys = Object.keys(next) as (keyof Sold)[];
  return { next, moved: keys.some((key) => next[key] !== store[key]) };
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
  const now = new Date();
  await tx
    .insert(oauthResourceTable)
    .values(
      added.map((host) => ({
        id: crypto.randomUUID(),
        identifier: shopMcpResource(host),
        name: shopMcpResource(host),
        allowedScopes: [...IDENTITY_SCOPES, ...SHOP_SCOPES],
        createdAt: now,
        updatedAt: now,
      })),
    )
    .onConflictDoNothing({ target: oauthResourceTable.identifier });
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
  const removed = (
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
  if (removed.length > 0) {
    await tx
      .delete(oauthResourceTable)
      .where(
        inArray(oauthResourceTable.identifier, removed.map(shopMcpResource)),
      );
  }
  return removed;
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
