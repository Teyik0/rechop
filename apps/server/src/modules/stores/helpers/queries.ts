import type { Tx } from "@spice-world/server/lib/db";
import { storeTenant, withTenant } from "@spice-world/server/lib/db";
import { and, asc, eq, inArray } from "drizzle-orm";

import {
  storeDomainTable,
  storeLocaleTable,
  storeTable,
} from "../../../../drizzle/schema";
import type * as StoreModel from "../model";

const storeColumns = {
  id: storeTable.id,
  handle: storeTable.handle,
  name: storeTable.name,
  createdAt: storeTable.createdAt,
  updatedAt: storeTable.updatedAt,
};

export const servedLocales = async (tx: Tx, storeId: string) =>
  await tx
    .select({
      code: storeLocaleTable.locale,
      isDefault: storeLocaleTable.isDefault,
    })
    .from(storeLocaleTable)
    .where(eq(storeLocaleTable.storeId, storeId))
    .orderBy(asc(storeLocaleTable.locale));

export const storeHosts = async (tx: Tx, storeId: string) =>
  (
    await tx
      .select({ host: storeDomainTable.host })
      .from(storeDomainTable)
      .where(eq(storeDomainTable.storeId, storeId))
      .orderBy(asc(storeDomainTable.host))
  ).map(({ host }) => host);

export async function readStores(
  tx: Tx,
  organizationId: string,
  storeId?: string,
): Promise<StoreModel.storeResult[]> {
  const stores = await tx
    .select(storeColumns)
    .from(storeTable)
    .where(
      and(
        eq(storeTable.organizationId, organizationId),
        storeId ? eq(storeTable.id, storeId) : undefined,
      ),
    )
    .orderBy(asc(storeTable.createdAt), asc(storeTable.id));
  const ids = stores.map(({ id }) => id);
  if (ids.length === 0) {
    return [];
  }
  const [locales, domains] = await Promise.all([
    tx
      .select({
        storeId: storeLocaleTable.storeId,
        code: storeLocaleTable.locale,
        isDefault: storeLocaleTable.isDefault,
      })
      .from(storeLocaleTable)
      .where(inArray(storeLocaleTable.storeId, ids))
      .orderBy(asc(storeLocaleTable.locale)),
    tx
      .select({
        storeId: storeDomainTable.storeId,
        host: storeDomainTable.host,
      })
      .from(storeDomainTable)
      .where(inArray(storeDomainTable.storeId, ids))
      .orderBy(asc(storeDomainTable.host)),
  ]);
  return stores.map((store) => ({
    ...store,
    locales: locales.flatMap(({ storeId: owner, ...locale }) =>
      owner === store.id ? [locale] : [],
    ),
    domains: domains.flatMap(({ storeId: owner, host }) =>
      owner === store.id ? [host] : [],
    ),
  }));
}

export async function liveShop(storeId: string) {
  const tenant = await storeTenant(storeId);
  if (!tenant) {
    return;
  }
  const { organizationId } = tenant;
  const locales = await withTenant(organizationId, (tx) =>
    servedLocales(tx, storeId),
  );
  return { id: storeId, organizationId, locales };
}

export type Shop = NonNullable<Awaited<ReturnType<typeof liveShop>>>;
