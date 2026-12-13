import { purge, tag } from "@rechop/server/lib/cdn";
import { catchConstraints, withTenant } from "@rechop/server/lib/db";
import { storeOfHost } from "@rechop/server/lib/hosts";
import { and, eq, sql } from "drizzle-orm";
import { status } from "elysia";

import {
  priceListTable,
  storeLocaleTable,
  storeTable,
} from "../../../drizzle/schema";
import { firstPool } from "../locations/helpers/queries";
import { PriceListUnknown, StoreCurrencyMismatch } from "../price-lists/errors";
import {
  StoreHandleReserved,
  StoreHandleTaken,
  StoreLocaleOffline,
  StoreNotFound,
  StoreProductUnknown,
} from "./errors";
import { lockAssorted, writeAssortment } from "./helpers/assortment-writes";
import { lockLiveLocales, planLocales, writeLocales } from "./helpers/locales";
import type { Shop } from "./helpers/queries";
import {
  liveShop,
  readStore,
  readStores,
  servedLocales,
} from "./helpers/queries";
import { editedStore, lockSources } from "./helpers/writes";
import type * as StoreModel from "./model";

export const storeService = {
  async list({ organizationId }: { organizationId: string }) {
    return await withTenant(organizationId, (tx) =>
      readStores(tx, organizationId),
    );
  },

  async get({
    organizationId,
    storeId,
  }: StoreModel.storeParams & { organizationId: string }) {
    const store = await withTenant(organizationId, (tx) =>
      readStore(tx, organizationId, storeId),
    );
    return store ?? new StoreNotFound();
  },

  async post({
    organizationId,
    name,
    handle,
    locales,
    defaultLocale,
    priceListId,
    assortment,
    stockPoolId,
  }: StoreModel.postBody & { organizationId: string }) {
    const store = await catchConstraints(
      [StoreHandleTaken, StoreHandleReserved, PriceListUnknown],
      withTenant(organizationId, async (tx) => {
        const live = await lockLiveLocales(tx);
        const offline = locales.filter((code) => !live.has(code));
        if (offline.length > 0) {
          return new StoreLocaleOffline("locales", offline);
        }
        const pool = stockPoolId ?? (await firstPool(tx));
        const unknown = await lockSources(tx, {
          priceListId,
          stockPoolId: pool,
        });
        if (unknown) {
          return unknown;
        }
        const id = Bun.randomUUIDv7();
        await tx.insert(storeTable).select(
          tx
            .select({
              id: sql`${id}::uuid`.as("id"),
              name: sql`${name}`.as("name"),
              handle: sql`${handle}`.as("handle"),
              priceListId: priceListTable.id,
              currency: priceListTable.currency,
              assortment: sql`${assortment ?? "ALL"}::"Assortment"`.as(
                "assortment",
              ),
              stockPoolId: sql`${pool ?? null}::uuid`.as("stockPoolId"),
            })
            .from(priceListTable)
            .where(eq(priceListTable.id, priceListId)),
        );
        await tx.insert(storeLocaleTable).values(
          locales.map((locale) => ({
            storeId: id,
            locale,
            isDefault: locale === defaultLocale,
          })),
        );
        const created = await readStore(tx, organizationId, id);
        return created as StoreModel.storeResult;
      }),
    );
    return store instanceof Error ? store : status("Created", store);
  },

  async patch({
    organizationId,
    storeId,
    name,
    defaultLocale,
    locales = {},
    priceListId,
    currency,
    assortment,
    stockPoolId,
    products = {},
  }: StoreModel.storeParams &
    StoreModel.patchBody & { organizationId: string }) {
    const outcome = await catchConstraints(
      [StoreCurrencyMismatch, PriceListUnknown, StoreProductUnknown],
      withTenant(organizationId, async (tx) => {
        const live = await lockLiveLocales(tx);
        const [store] = await tx
          .select({
            name: storeTable.name,
            priceListId: storeTable.priceListId,
            currency: storeTable.currency,
            assortment: storeTable.assortment,
            stockPoolId: storeTable.stockPoolId,
          })
          .from(storeTable)
          .where(
            and(
              eq(storeTable.id, storeId),
              eq(storeTable.organizationId, organizationId),
            ),
          )
          .for("no key update");
        if (!store) {
          return new StoreNotFound();
        }
        const unknown = await lockSources(tx, { priceListId, stockPoolId });
        if (unknown) {
          return unknown;
        }
        const { problem, ...plan } = planLocales({
          current: await servedLocales(tx, storeId),
          live,
          ...locales,
          defaultLocale,
        });
        if (problem) {
          return problem;
        }
        const unknownProduct = await lockAssorted(tx, products);
        if (unknownProduct) {
          return unknownProduct;
        }
        const localesChanged = await writeLocales(tx, storeId, plan);
        const { next, moved } = editedStore(store, {
          name,
          priceListId,
          currency,
          assortment,
          stockPoolId,
        });
        const assorted = await writeAssortment(tx, storeId, {
          ...products,
          assortment: next.assortment,
          reset: next.assortment !== store.assortment,
        });
        const changed = moved || localesChanged || assorted;
        if (changed) {
          await tx
            .update(storeTable)
            .set(next)
            .where(eq(storeTable.id, storeId));
        }
        const result = await readStore(tx, organizationId, storeId);
        return {
          changed,
          removed: plan.removed,
          store: result as StoreModel.storeResult,
        };
      }),
    );
    if (outcome instanceof Error) {
      return outcome;
    }
    const { changed, removed, store } = outcome;
    if (changed) {
      await purge({
        stale: [tag.store(storeId), ...store.domains.map(tag.host)],
        gone: removed.map((code) => tag.storeLocale(storeId, code)),
      });
    }
    return store;
  },

  locales(shop: Shop) {
    return shop.locales;
  },

  async byHost({ host }: StoreModel.hostParams) {
    const served = await storeOfHost(host);
    const shop = served && (await liveShop(served.id));
    return shop
      ? {
          id: shop.id,
          name: shop.name,
          currency: shop.currency,
          locales: shop.locales,
        }
      : new StoreNotFound();
  },
};
