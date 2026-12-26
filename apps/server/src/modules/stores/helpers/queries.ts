import type { Tx } from "@rechop/server/lib/db";
import { storeShop } from "@rechop/server/lib/db";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";

import {
  stockPoolLocationTable,
  storeDomainTable,
  storeLocaleTable,
  storeProductTable,
  storeSiteTable,
  storeTable,
} from "../../../../drizzle/schema";
import type * as StoreModel from "../model";
import { readGallery } from "./gallery";
import { ratesOf, readRates } from "./shipping";
import { proofOf } from "./sites";

const storeColumns = {
  id: storeTable.id,
  handle: storeTable.handle,
  name: storeTable.name,
  contactEmail: storeTable.contactEmail,
  priceListId: storeTable.priceListId,
  currency: storeTable.currency,
  assortment: storeTable.assortment,
  version: storeTable.version,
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
    .orderBy(desc(storeLocaleTable.isDefault), asc(storeLocaleTable.locale));

export async function readStore(
  tx: Tx,
  organizationId: string,
  storeId: string,
): Promise<StoreModel.storeResult | undefined> {
  const [[store], exceptions, gallery] = await Promise.all([
    readStores(tx, organizationId, storeId),
    tx.$count(storeProductTable, eq(storeProductTable.storeId, storeId)),
    readGallery(tx, storeId),
  ]);
  return store && { ...store, exceptions, gallery };
}

export async function readStores(
  tx: Tx,
  organizationId: string,
  storeId?: string,
): Promise<StoreModel.storeListItem[]> {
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
  const [rates, places, locales, domains, sites] = await Promise.all([
    readRates(tx, ids),
    tx
      .select({
        storeId: storeTable.id,
        id: stockPoolLocationTable.locationId,
      })
      .from(storeTable)
      .innerJoin(
        stockPoolLocationTable,
        eq(stockPoolLocationTable.stockPoolId, storeTable.stockPoolId),
      )
      .where(inArray(storeTable.id, ids))
      .orderBy(
        asc(stockPoolLocationTable.priority),
        asc(stockPoolLocationTable.locationId),
      ),
    tx
      .select({
        storeId: storeLocaleTable.storeId,
        code: storeLocaleTable.locale,
        isDefault: storeLocaleTable.isDefault,
      })
      .from(storeLocaleTable)
      .where(inArray(storeLocaleTable.storeId, ids))
      .orderBy(desc(storeLocaleTable.isDefault), asc(storeLocaleTable.locale)),
    tx
      .select({
        storeId: storeDomainTable.storeId,
        host: storeDomainTable.host,
      })
      .from(storeDomainTable)
      .where(inArray(storeDomainTable.storeId, ids))
      .orderBy(asc(storeDomainTable.host)),
    tx
      .select({
        storeId: storeSiteTable.storeId,
        host: storeSiteTable.host,
        verified: sql<boolean>`${storeSiteTable.verifiedAt} is not null`,
      })
      .from(storeSiteTable)
      .where(inArray(storeSiteTable.storeId, ids))
      .orderBy(asc(storeSiteTable.host)),
  ]);
  const sharing = await tx
    .select({ id: storeTable.id, priceListId: storeTable.priceListId })
    .from(storeTable)
    .where(
      inArray(
        storeTable.priceListId,
        stores.map(({ priceListId }) => priceListId),
      ),
    )
    .orderBy(asc(storeTable.id));
  return stores.map(({ priceListId, ...store }) => ({
    ...store,
    sharesPricesWith: sharing.flatMap(({ id, priceListId: list }) =>
      list === priceListId && id !== store.id ? [id] : [],
    ),
    locations: places.flatMap(({ storeId: seller, id }) =>
      seller === store.id ? [id] : [],
    ),
    locales: locales.flatMap(({ storeId: owner, ...locale }) =>
      owner === store.id ? [locale] : [],
    ),
    shipping: ratesOf(rates, store.id),
    domains: domains.flatMap(({ storeId: owner, host }) =>
      owner === store.id ? [host] : [],
    ),
    sites: sites.flatMap(({ storeId: owner, host, verified }) =>
      owner === store.id
        ? [
            {
              host,
              verified,
              proof: verified ? null : proofOf(organizationId, host),
            },
          ]
        : [],
    ),
  }));
}

export async function liveShop(storeId: string) {
  const store = await storeShop(storeId);
  return store && { id: storeId, ...store };
}

export type Shop = NonNullable<Awaited<ReturnType<typeof liveShop>>>;
