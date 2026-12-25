import { purge, tag } from "@rechop/server/lib/cdn";
import {
  allOrNothing,
  catchConstraints,
  SNAPSHOT,
  withTenant,
} from "@rechop/server/lib/db";
import { txtRecords } from "@rechop/server/lib/dns";
import { storeOfHost } from "@rechop/server/lib/hosts";
import { forgetSites } from "@rechop/server/lib/hosts/sites";
import { and, eq } from "drizzle-orm";
import { status } from "elysia";

import { storeSiteTable } from "../../../drizzle/schema";
import { freeShippingFrom } from "../discounts/helpers/redeem";
import { patchProblem } from "../errors";
import { lockLocales } from "../locales/helpers/queries";
import type { languageCode } from "../locales/model";
import { LocationLimit, LocationNameTaken } from "../locations/errors";
import { lockStorePool } from "../locations/helpers/pools";
import {
  lockOrganization,
  unknownLocations,
} from "../locations/helpers/queries";
import type { MemberRole } from "../organizations/helpers/api-keys";
import { storePricing } from "../price-lists/helpers/queries";
import {
  fillShelves,
  lockReshelved,
  openShelf,
} from "../products/helpers/shelf-fill";
import type { ExpectedVersion } from "../shared";
import {
  DnsUnavailable,
  SiteNotFound,
  SiteNotProven,
  SiteTaken,
  StoreCurrencyMismatch,
  StoreHandleReserved,
  StoreHandleTaken,
  StoreLimit,
  StoreNotFound,
  StoreOwnerRequired,
  StoreProductUnknown,
} from "./errors";
import { unknownProducts, writeAssortment } from "./helpers/assortment-writes";
import { createStore } from "./helpers/create";
import {
  planGallery,
  publishedPhotos,
  uploadGallery,
  writeGallery,
} from "./helpers/gallery";
import { liveCodes, planLocales, writeLocales } from "./helpers/locales";
import {
  dropPriceList,
  lockEditedStore,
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
import { contactOf, writeStore } from "./helpers/writes";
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
    role,
    ...input
  }: StoreModel.postBody & MemberRole) {
    if (role !== "owner") {
      return new StoreOwnerRequired();
    }
    const store = await settleCopy(
      catchConstraints(
        [
          StoreHandleTaken,
          StoreHandleReserved,
          StoreCurrencyMismatch,
          StoreLimit,
          LocationNameTaken,
          LocationLimit,
        ],
        allOrNothing(organizationId, (tx) =>
          createStore(tx, organizationId, input),
        ),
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
    contactEmail,
    defaultLocale,
    locales = {},
    prices,
    currency,
    assortment,
    locations,
    products = {},
    shipping = {},
    sites = {},
    gallery,
    expectedVersion,
  }: StoreModel.storeParams &
    StoreModel.patchBody &
    ExpectedVersion & { organizationId: string }) {
    const sent = await uploadGallery(organizationId, {
      storeId,
      gallery,
      expectedVersion,
    });
    if (sent instanceof Error) {
      return sent;
    }
    const outcome = await settleCopy(
      catchConstraints(
        [StoreCurrencyMismatch, StoreProductUnknown],
        allOrNothing(organizationId, async (tx) => {
          if (locations) {
            await lockOrganization(tx);
          }
          const known = await lockLocales(tx);
          const edited = await lockEditedStore(
            tx,
            storeId,
            prices,
            expectedVersion,
          );
          if (edited instanceof Error) {
            return edited;
          }
          const { store, source } = edited;
          const sold = currency ?? store.currency;
          const { problems, ...localePlan } = planLocales({
            current: await servedLocales(tx, storeId),
            live: liveCodes(known),
            ...locales,
            defaultLocale,
          });
          const rates = planRates(
            ratesOf(await readRates(tx, [storeId]), storeId),
            shipping,
            sold !== store.currency,
          );
          const sitePlan = await planStoreSites(tx, storeId, sites);
          const photos = await planGallery(tx, storeId, known, sent);
          const problem = patchProblem([
            ...pricesProblems(sold, store, prices, source),
            ...rates.problems,
            ...sitePlan.problems,
            ...photos.problems,
            ...problems,
            ...(await unknownLocations(tx, locations)),
            ...(await unknownProducts(tx, products)),
          ]);
          const refused = problem ?? sitePlan.overLimit;
          if (refused) {
            return refused;
          }
          const lists = await lockPrices(tx, store, prices, source);
          const stockPoolId = await lockStorePool(
            tx,
            store.stockPoolId,
            locations,
          );
          if (stockPoolId instanceof Error) {
            return patchProblem([stockPoolId]);
          }
          const reshelved = await lockReshelved(tx, store, {
            stockPoolId,
            priceListId: lists.target,
          });
          const placed = await placePrices(tx, sold, lists, products);
          if (placed instanceof Error) {
            return patchProblem([placed]);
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

          const rehung = await writeGallery(tx, storeId, photos);
          const replyTo = contactOf(store, contactEmail);

          await openShelf(tx, { stockPoolId, priceListId, unpriced });
          await dropRates(tx, storeId, rates.replaced);
          await writeStore(
            tx,
            storeId,
            {
              name: name ?? store.name,
              contactEmail: replyTo,
              priceListId,
              currency: sold,
              assortment: mode,
              stockPoolId,
            },
            changed ||
              rehung ||
              replyTo !== store.contactEmail ||
              sitePlan.claimed.length + sitePlan.dropped.length > 0,
          );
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

  async gallery(shop: Shop, locale: languageCode) {
    return await withTenant(shop.organizationId, (tx) =>
      publishedPhotos(tx, shop.id, locale),
    );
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
