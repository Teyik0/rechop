import { purge, tag } from "@spice-world/server/lib/cdn";
import { catchConstraints, withTenant } from "@spice-world/server/lib/db";
import { storeOfHost } from "@spice-world/server/lib/hosts";
import { and, eq } from "drizzle-orm";
import { status } from "elysia";

import { storeLocaleTable, storeTable } from "../../../drizzle/schema";
import {
  StoreHandleReserved,
  StoreHandleTaken,
  StoreLocaleOffline,
  StoreNotFound,
} from "./errors";
import { lockLiveLocales, planLocales, writeLocales } from "./helpers/locales";
import type { Shop } from "./helpers/queries";
import { liveShop, readStores, servedLocales } from "./helpers/queries";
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
    const [store] = await withTenant(organizationId, (tx) =>
      readStores(tx, organizationId, storeId),
    );
    return store ?? new StoreNotFound();
  },

  async post({
    organizationId,
    name,
    handle,
    locales,
    defaultLocale,
  }: StoreModel.postBody & { organizationId: string }) {
    const store = await catchConstraints(
      [StoreHandleTaken, StoreHandleReserved],
      withTenant(organizationId, async (tx) => {
        const live = await lockLiveLocales(tx);
        const offline = locales.filter((code) => !live.has(code));
        if (offline.length > 0) {
          return new StoreLocaleOffline("locales", offline);
        }
        const id = Bun.randomUUIDv7();
        await tx.insert(storeTable).values({ id, name, handle });
        await tx.insert(storeLocaleTable).values(
          locales.map((locale) => ({
            storeId: id,
            locale,
            isDefault: locale === defaultLocale,
          })),
        );
        const [created] = await readStores(tx, organizationId, id);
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
  }: StoreModel.storeParams &
    StoreModel.patchBody & { organizationId: string }) {
    const outcome = await withTenant(organizationId, async (tx) => {
      const live = await lockLiveLocales(tx);
      const [store] = await tx
        .select({ name: storeTable.name })
        .from(storeTable)
        .where(
          and(
            eq(storeTable.id, storeId),
            eq(storeTable.organizationId, organizationId),
          ),
        )
        .for("update");
      if (!store) {
        return new StoreNotFound();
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
      const localesChanged = await writeLocales(tx, storeId, plan);
      const changed =
        (name !== undefined && name !== store.name) || localesChanged;
      if (changed) {
        await tx
          .update(storeTable)
          .set({ name: name ?? store.name })
          .where(eq(storeTable.id, storeId));
      }
      const [result] = await readStores(tx, organizationId, storeId);
      return {
        changed,
        removed: plan.removed,
        store: result as StoreModel.storeResult,
      };
    });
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
      ? { id: shop.id, name: shop.name, locales: shop.locales }
      : new StoreNotFound();
  },
};
