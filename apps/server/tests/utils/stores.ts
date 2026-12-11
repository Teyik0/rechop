import type { languageCode } from "@spice-world/server/modules/locales/model";
import { addDomains } from "@spice-world/server/modules/stores/helpers/writes";
import { eq, sql } from "drizzle-orm";

import { storeLocaleTable, storeTable } from "../../drizzle/schema";
import type { TestDatabase } from "./db-manager";

export const SHOP_HOSTS = ["localhost:4172", "localhost:4173"] as const;

const tenantOf = async ({ db }: TestDatabase, storeId: string) => {
  const [store] = await db
    .select({ organizationId: storeTable.organizationId })
    .from(storeTable)
    .where(eq(storeTable.id, storeId));
  if (!store) {
    throw new Error(`No store ${storeId}`);
  }
  return store.organizationId;
};

export const serveShopHosts = async (testDb: TestDatabase) => {
  const [store] = await testDb.db
    .select({ id: storeTable.id, organizationId: storeTable.organizationId })
    .from(storeTable)
    .where(eq(storeTable.handle, "spice-world"));
  if (!store) {
    throw new Error("The migrations create the Spice World store");
  }
  await testDb.db.transaction(async (tx) => {
    await tx.execute(
      sql`select set_config('app.organization_id', ${store.organizationId}, true)`,
    );
    await addDomains(tx, store.id, SHOP_HOSTS);
  });
  return store.id;
};

export const serveLocales = async (
  testDb: TestDatabase,
  storeId: string,
  locales: readonly languageCode[],
) => {
  const organizationId = await tenantOf(testDb, storeId);
  await testDb.db
    .insert(storeLocaleTable)
    .values(locales.map((locale) => ({ storeId, locale, organizationId })));
};
