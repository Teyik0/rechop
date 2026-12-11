import { purge, tag } from "@spice-world/server/lib/cdn";
import { catchConstraints, withTenant } from "@spice-world/server/lib/db";
import { forgetHosts, storeOfHost } from "@spice-world/server/lib/hosts";
import { and, eq } from "drizzle-orm";
import { status } from "elysia";

import { storeLocaleTable, storeTable } from "../../../drizzle/schema";
import {
  StoreDomainsFull,
  StoreDomainTaken,
  StoreHandleReserved,
  StoreHandleTaken,
  StoreLocaleOffline,
  StoreNotFound,
} from "./errors";
import { lockLiveLocales, planLocales, writeLocales } from "./helpers/locales";
import type { Shop } from "./helpers/queries";
import { readStores, servedLocales, storeHosts } from "./helpers/queries";
import { addDomains, removeDomains } from "./helpers/writes";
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
    domains = [],
  }: StoreModel.postBody & { organizationId: string }) {
    const outcome = await catchConstraints(
      [StoreHandleTaken, StoreHandleReserved, StoreDomainTaken],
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
        const added = await addDomains(tx, id, domains);
        const [store] = await readStores(tx, organizationId, id);
        return { added, store: store as StoreModel.storeResult };
      }),
    );
    if (outcome instanceof Error) {
      return outcome;
    }
    forgetHosts(outcome.added);
    return status("Created", outcome.store);
  },

  async patch({
    organizationId,
    storeId,
    name,
    defaultLocale,
    locales = {},
    domains: { add: domainsAdded = [], remove: domainsRemoved = [] } = {},
  }: StoreModel.storeParams &
    StoreModel.patchBody & { organizationId: string }) {
    const outcome = await catchConstraints(
      [StoreDomainTaken, StoreDomainsFull],
      withTenant(organizationId, async (tx) => {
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
        const hostsBefore = await storeHosts(tx, storeId);
        const localesChanged = await writeLocales(tx, storeId, plan);
        const hostsRemoved = await removeDomains(tx, storeId, domainsRemoved);
        const hostsAdded = await addDomains(tx, storeId, domainsAdded);
        const changed =
          (name !== undefined && name !== store.name) ||
          localesChanged ||
          hostsAdded.length + hostsRemoved.length > 0;
        if (changed) {
          await tx
            .update(storeTable)
            .set({ name: name ?? store.name })
            .where(eq(storeTable.id, storeId));
        }
        const [result] = await readStores(tx, organizationId, storeId);
        return {
          changed,
          hosts: [...new Set([...hostsBefore, ...hostsAdded])],
          hostsAdded,
          hostsRemoved,
          removed: plan.removed,
          store: result as StoreModel.storeResult,
        };
      }),
    );
    if (outcome instanceof Error) {
      return outcome;
    }
    const { changed, hosts, hostsAdded, hostsRemoved, removed, store } =
      outcome;
    if (changed) {
      forgetHosts([...hostsAdded, ...hostsRemoved]);
      await purge({
        stale: [tag.store(storeId), ...hosts.map(tag.host)],
        gone: [
          ...removed.map((code) => tag.storeLocale(storeId, code)),
          ...hostsRemoved.map(tag.host),
        ],
      });
    }
    return store;
  },

  locales(shop: Shop) {
    return shop.locales;
  },

  async byHost({ host }: StoreModel.hostParams) {
    const shop = await storeOfHost(host);
    if (!shop) {
      return new StoreNotFound();
    }
    const [store] = await withTenant(shop.organizationId, (tx) =>
      readStores(tx, shop.organizationId, shop.id),
    );
    return store
      ? { id: store.id, name: store.name, locales: store.locales }
      : new StoreNotFound();
  },
};
