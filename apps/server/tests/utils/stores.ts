import { setTenant } from "@rechop/server/lib/db/tenant";
import type { languageCode } from "@rechop/server/modules/locales/model";
import type * as PaymentModel from "@rechop/server/modules/payments/model";
import {
  addDomains,
  removeDomains,
} from "@rechop/server/modules/stores/helpers/writes";
import type * as SubscriptionModel from "@rechop/server/modules/subscriptions/model";
import { and, eq, isNull } from "drizzle-orm";

import {
  legalTextTable,
  paymentAccountTable,
  storeLocaleTable,
  storeTable,
  subscriptionTable,
} from "../../drizzle/schema";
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

const writeDomains = async (
  testDb: TestDatabase,
  storeId: string,
  { add = [], remove = [] }: { add?: string[]; remove?: string[] },
) => {
  const organizationId = await tenantOf(testDb, storeId);
  return await testDb.db.transaction(async (tx) => {
    await setTenant(tx, organizationId);
    return [
      ...(await removeDomains(tx, storeId, remove)),
      ...(await addDomains(tx, storeId, add)),
    ];
  });
};

export const serveDomains: typeof writeDomains = async (...args) => {
  const written = await writeDomains(...args);
  const { forgetHosts } = await import("@rechop/server/lib/hosts");
  forgetHosts(written);
  return written;
};

export const serveShopHosts = async (testDb: TestDatabase) => {
  const [store] = await testDb.db
    .select({ id: storeTable.id })
    .from(storeTable)
    .where(eq(storeTable.handle, "spice-world"));
  if (!store) {
    throw new Error("The migrations create the Spice World store");
  }
  await writeDomains(testDb, store.id, { add: [...SHOP_HOSTS] });
  return store.id;
};

export const shopPriceListId = async (
  { db }: TestDatabase,
  storeId: string,
) => {
  const [store] = await db
    .select({ priceListId: storeTable.priceListId })
    .from(storeTable)
    .where(eq(storeTable.id, storeId));
  if (!store) {
    throw new Error(`No store ${storeId}`);
  }
  return store.priceListId;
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

export const openTestPayments = async (
  { db }: Pick<TestDatabase, "db">,
  organizationId: string,
  status: PaymentModel.status = "ACTIVE",
) =>
  await db.transaction(async (tx) => {
    await setTenant(tx, organizationId);
    await tx
      .insert(paymentAccountTable)
      .values({
        id: Bun.randomUUIDv7(),
        organizationId,
        stripeAccountId: `acct_test_${organizationId}`,
        status,
      })
      .onConflictDoNothing({
        target: paymentAccountTable.organizationId,
        where: isNull(paymentAccountTable.replacedAt),
      });
    const [opened] = await tx
      .select({ id: paymentAccountTable.id })
      .from(paymentAccountTable)
      .where(
        and(
          eq(paymentAccountTable.organizationId, organizationId),
          isNull(paymentAccountTable.replacedAt),
        ),
      );
    if (!opened) {
      throw new Error(`No payment account for ${organizationId}`);
    }
    return opened.id;
  });

export const setPlan = async (
  { db }: Pick<TestDatabase, "db">,
  organizationId: string,
  plan: SubscriptionModel.plan,
) => {
  const paid = {
    plan,
    status: "ACTIVE" as const,
    stripeSubscriptionId: `sub_test_${organizationId}`,
    periodEnd: new Date(Date.now() + 30 * 86_400_000),
  };
  const state =
    plan === "FREE"
      ? { plan, status: "INACTIVE" as const, periodEnd: null }
      : paid;
  await db
    .insert(subscriptionTable)
    .values({
      organizationId,
      stripeCustomerId: `cus_test_${organizationId}`,
      ...state,
    })
    .onConflictDoUpdate({
      target: subscriptionTable.organizationId,
      set: state,
    });
};

export const acceptedTermsId = async (
  testDb: TestDatabase,
  storeId: string,
) => {
  const [terms] = await testDb.db
    .select({ id: legalTextTable.id })
    .from(legalTextTable)
    .where(
      and(
        eq(legalTextTable.organizationId, await tenantOf(testDb, storeId)),
        eq(legalTextTable.kind, "TERMS"),
        eq(legalTextTable.locale, "fr"),
      ),
    );
  if (!terms) {
    throw new Error("The migrations give Spice World its demo terms");
  }
  return terms.id;
};
