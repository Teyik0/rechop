import { purge, tag } from "@rechop/server/lib/cdn";
import { catchConstraints, SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import { txtRecords } from "@rechop/server/lib/dns";
import { storeOfHost } from "@rechop/server/lib/hosts";
import { forgetSites } from "@rechop/server/lib/hosts/sites";
import { and, eq } from "drizzle-orm";
import { status } from "elysia";

import {
  storeLocaleTable,
  storeSiteTable,
  storeTable,
} from "../../../drizzle/schema";
import { freeShippingFrom } from "../discounts/helpers/redeem";
import { patchProblem } from "../errors";
import {
  firstPool,
  lockPool,
  unknownPools,
} from "../locations/helpers/queries";
import { storePricing } from "../price-lists/helpers/queries";
import {
  fillShelves,
  lockReshelved,
  lockShelves,
  openShelf,
} from "../products/helpers/shelf-fill";
import {
  DnsUnavailable,
  SiteNotFound,
  SiteNotProven,
  SiteTaken,
  StoreCurrencyMismatch,
  StoreHandleReserved,
  StoreHandleTaken,
  StoreLocaleOffline,
  StoreNotFound,
  StoreProductUnknown,
} from "./errors";
import { unknownProducts, writeAssortment } from "./helpers/assortment-writes";
import { lockLiveLocales, planLocales, writeLocales } from "./helpers/locales";
import {
  dropPriceList,
  lockPricedStore,
  lockPrices,
  placePrices,
  pricesProblems,
  settleCopy,
} from "./helpers/prices";
import type { Shop } from "./helpers/queries";
import {
  liveShop,
  readStore,
  readStores,
  servedLocales,
} from "./helpers/queries";
import {
  addRates,
  dropRates,
  planRates,
  ratesOf,
  readRates,
} from "./helpers/shipping";
import {
  claimSites,
  planStoreSites,
  proveSite,
  removeSites,
} from "./helpers/site-writes";
import { proofOf } from "./helpers/sites";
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
    currency,
    prices,
    assortment,
    stockPoolId,
    shipping = [],
  }: StoreModel.postBody & { organizationId: string }) {
    const store = await settleCopy(
      catchConstraints(
        [StoreHandleTaken, StoreHandleReserved, StoreCurrencyMismatch],
        withTenant(organizationId, async (tx) => {
          const live = await lockLiveLocales(tx);
          const offline = locales.filter((code) => !live.has(code));
          if (offline.length > 0) {
            return new StoreLocaleOffline("locales", offline);
          }
          const id = Bun.randomUUIDv7();
          const plan = prices ?? {};
          const { source } = await lockPricedStore(tx, id, plan);
          const [problem] = pricesProblems(currency, undefined, plan, source);
          if (problem) {
            return problem;
          }
          const lists = await lockPrices(tx, undefined, plan, source);
          const pool = stockPoolId
            ? await lockPool(tx, stockPoolId)
            : await firstPool(tx);
          if (pool instanceof Error) {
            return pool;
          }
          if (lists.target) {
            await lockShelves(tx, [
              { stockPoolId: pool, priceListId: lists.target },
            ]);
          }
          const placed = await placePrices(tx, currency, lists);
          if (placed instanceof Error) {
            return placed;
          }
          const { priceListId, unpriced } = placed;
          await openShelf(tx, { stockPoolId: pool, priceListId, unpriced });
          await tx.insert(storeTable).values({
            id,
            name,
            handle,
            priceListId,
            currency,
            assortment: assortment ?? "ALL",
            stockPoolId: pool,
          });
          await tx.insert(storeLocaleTable).values(
            locales.map((locale) => ({
              storeId: id,
              locale,
              isDefault: locale === defaultLocale,
            })),
          );
          await addRates(tx, id, currency, shipping);
          const created = await readStore(tx, organizationId, id);
          return created as StoreModel.storeResult;
        }),
      ),
    );
    if (store instanceof Error) {
      return store;
    }
    await fillShelves(organizationId);
    return status("Created", store);
  },

  async patch({
    organizationId,
    storeId,
    name,
    defaultLocale,
    locales = {},
    prices,
    currency,
    assortment,
    stockPoolId,
    products = {},
    shipping = {},
    sites = {},
  }: StoreModel.storeParams &
    StoreModel.patchBody & { organizationId: string }) {
    const outcome = await settleCopy(
      catchConstraints(
        [StoreCurrencyMismatch, StoreProductUnknown],
        withTenant(organizationId, async (tx) => {
          const live = await lockLiveLocales(tx);
          const { store, source } = await lockPricedStore(tx, storeId, prices);
          if (!store) {
            return new StoreNotFound();
          }
          const sold = currency ?? store.currency;
          const { problems, ...localePlan } = planLocales({
            current: await servedLocales(tx, storeId),
            live,
            ...locales,
            defaultLocale,
          });
          const rates = planRates(
            ratesOf(await readRates(tx, [storeId]), storeId),
            shipping,
            sold !== store.currency,
          );
          const sitePlan = await planStoreSites(tx, storeId, sites);
          const problem = patchProblem([
            ...pricesProblems(sold, store, prices, source),
            ...rates.problems,
            ...sitePlan.problems,
            ...problems,
            ...(await unknownPools(tx, stockPoolId)),
            ...(await unknownProducts(tx, products)),
          ]);
          const refused = problem ?? sitePlan.overLimit;
          if (refused) {
            return refused;
          }
          const lists = await lockPrices(tx, store, prices, source);
          const pool = await lockPool(tx, stockPoolId ?? store.stockPoolId);
          if (pool instanceof Error) {
            return pool;
          }
          const reshelved = await lockReshelved(tx, store, {
            stockPoolId: pool,
            priceListId: lists.target,
          });
          const placed = await placePrices(tx, sold, lists, products);
          if (placed instanceof Error) {
            return placed;
          }
          const { priceListId, repriced, unpriced } = placed;
          const { released } = lists;
          const localesChanged = await writeLocales(tx, storeId, localePlan);
          const mode = assortment ?? store.assortment;
          const reset = mode !== store.assortment;
          const assorted = await writeAssortment(tx, storeId, {
            ...products,
            assortment: mode,
            reset,
          });
          const changed =
            (name !== undefined && name !== store.name) ||
            localesChanged ||
            repriced ||
            reset ||
            assorted ||
            reshelved ||
            rates.replaced.length + rates.written.length > 0 ||
            sold !== store.currency;

          await openShelf(tx, { stockPoolId: pool, priceListId, unpriced });
          await dropRates(tx, storeId, rates.replaced);
          if (changed) {
            await tx
              .update(storeTable)
              .set({
                name: name ?? store.name,
                priceListId,
                currency: sold,
                assortment: mode,
                stockPoolId: pool,
              })
              .where(eq(storeTable.id, storeId));
          }
          await addRates(tx, storeId, sold, rates.written);
          await removeSites(tx, storeId, sitePlan.dropped);
          await claimSites(tx, storeId, sitePlan.claimed);
          if (released) {
            await dropPriceList(tx, released);
          }
          const result = await readStore(tx, organizationId, storeId);
          return {
            changed,
            reshelved,
            resold: repriced || reset || assorted,
            removed: localePlan.removed,
            store: result as StoreModel.storeResult,
          };
        }),
      ),
    );
    if (outcome instanceof Error) {
      return outcome;
    }
    forgetSites([storeId]);
    const { changed, reshelved, resold, removed, store } = outcome;
    if (changed) {
      const pages = [tag.store(storeId)];
      const dropped = removed.map((code) => tag.storeLocale(storeId, code));
      await purge(
        organizationId,
        resold
          ? { gone: [...pages, ...dropped] }
          : { stale: pages, gone: dropped },
      );
    }
    if (reshelved) {
      await fillShelves(organizationId);
    }
    return store;
  },

  locales(shop: Shop) {
    return shop.locales;
  },

  async byHost({ host }: StoreModel.hostParams) {
    const served = await storeOfHost(host);
    const shop = served && (await liveShop(served.id));
    if (!shop) {
      return new StoreNotFound();
    }
    const { id, name, locales, organizationId } = shop;
    return await withTenant(
      organizationId,
      async (tx) => {
        const store = await storePricing(tx, id);
        return store instanceof Error
          ? store
          : {
              id,
              name,
              currency: store.currency,
              locales,
              shipping: ratesOf(await readRates(tx, [id]), id),
              freeShippingFrom: await freeShippingFrom(tx, store),
            };
      },
      SNAPSHOT,
    );
  },

  async verifySite({
    organizationId,
    storeId,
    host,
  }: StoreModel.siteParams & { organizationId: string }) {
    const [site] = await withTenant(organizationId, (tx) =>
      tx
        .select({ verifiedAt: storeSiteTable.verifiedAt })
        .from(storeSiteTable)
        .where(
          and(
            eq(storeSiteTable.storeId, storeId),
            eq(storeSiteTable.host, host),
          ),
        ),
    );
    if (!site) {
      return new SiteNotFound();
    }
    if (!site.verifiedAt) {
      const proof = proofOf(organizationId, host);
      let found: string[];
      try {
        found = await txtRecords(proof.name);
      } catch {
        return new DnsUnavailable();
      }
      if (!found.includes(proof.value)) {
        return new SiteNotProven(proof);
      }
      const proven = await catchConstraints(
        [SiteTaken],
        withTenant(organizationId, (tx) => proveSite(tx, storeId, host)),
      );
      if (proven instanceof Error) {
        return proven;
      }
      if (!proven) {
        return new SiteNotFound();
      }
      forgetSites([storeId, ...proven]);
    }
    return await this.get({ organizationId, storeId });
  },
};
