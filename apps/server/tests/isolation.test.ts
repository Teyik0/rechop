import { describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { collectionRouter } from "@rechop/server/modules/collections";
import { localeRouter } from "@rechop/server/modules/locales";
import { DrizzleQueryError, eq, sql } from "drizzle-orm";

import { cartTable, collectionTable, orderTable } from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import { APP_ROLE } from "./utils/db-manager";
import {
  createMember,
  createTestOrder,
  createTestUser,
  named,
  randomLowerString,
} from "./utils/helper";

const appDb = async () => (await import("@rechop/server/lib/db")).db;

const merchant = async () => {
  const { cookie, organizationId } = await createMember(testDb);
  return {
    organizationId,
    locales: treaty(localeRouter, { headers: { cookie } }).locales,
    collections: treaty(collectionRouter, { headers: { cookie } }).collections,
  };
};

describe.concurrent("Merchant isolation", () => {
  it("serves the app through a role that row level security binds", async () => {
    const db = await appDb();
    const [role] = await db.execute<{
      user: string;
      rolsuper: boolean;
      rolbypassrls: boolean;
    }>(
      sql`select current_user as user, rolsuper, rolbypassrls from pg_roles where rolname = current_user`,
    );
    expect(role).toEqual({
      user: APP_ROLE,
      rolsuper: false,
      rolbypassrls: false,
    });
  });

  it("refuses a write outside a merchant's transaction and shows it no row", async () => {
    const db = await appDb();
    const write = Promise.resolve(
      db
        .insert(collectionTable)
        .values({ id: Bun.randomUUIDv7(), handle: randomLowerString() }),
    );
    await expect(write).rejects.toBeInstanceOf(DrizzleQueryError);
    await expect(write).rejects.toMatchObject({
      cause: { errno: "42501" },
    });
    expect(await db.$count(collectionTable)).toBe(0);
  });

  it("binds every table that carries a merchant to row level security", async () => {
    const unbound = await testDb.db.execute<{ table: string }>(sql`
      select c.relname as table
      from pg_class c
      join pg_namespace n on n.oid = c.relnamespace
      join pg_attribute a on a.attrelid = c.oid and a.attname = 'organizationId'
      where n.nspname = 'public' and c.relkind = 'r'
        and not (c.relrowsecurity and exists (select from pg_policy p where p.polrelid = c.oid))
      order by 1`);
    expect(unbound.map(({ table }) => table)).toEqual(["invitation", "member"]);
  });

  it("clears only the dropped reference when a sale's catalogue row goes away", async () => {
    const keys = await testDb.db.execute<{
      key: string;
      cleared: string[];
    }>(sql`
      select k.conname as key,
        array(select a.attname from pg_attribute a
              where a.attrelid = k.conrelid and a.attnum = any(k.confdelsetcols)
              order by a.attname)::text[] as cleared
      from pg_constraint k
      where k.confdeltype = 'n'
        and k.conrelid in ('"OrderItem"'::regclass, '"OrderItemInventory"'::regclass, '"Cart"'::regclass)
      order by 1`);
    expect(keys).toEqual([
      { key: "Cart_discountCodeId_fkey", cleared: ["discountCodeId"] },
      { key: "OrderItemInventory_inventoryId_fkey", cleared: ["inventoryId"] },
      { key: "OrderItem_productId_fkey", cleared: ["productId"] },
      { key: "OrderItem_variantId_fkey", cleared: ["variantId"] },
    ]);
  });

  it("refuses a sale written for another merchant and hides the merchant's orders", async () => {
    const [{ organizationId }, userId] = await Promise.all([
      createMember(testDb),
      createTestUser(testDb),
    ]);
    const order = await createTestOrder(testDb, userId, "PAID");
    const { withTenant } = await import("@rechop/server/lib/db");
    const write = withTenant(organizationId, (tx) =>
      tx.insert(cartTable).values({
        storeId: spiceWorldStoreId,
        customerId: order.customerId,
        organizationId: testDb.shopOrganizationId,
      }),
    );
    await expect(write).rejects.toMatchObject({ cause: { errno: "42501" } });
    const [seen, own] = await Promise.all([
      withTenant(organizationId, (tx) =>
        tx.$count(orderTable, eq(orderTable.id, order.id)),
      ),
      withTenant(testDb.shopOrganizationId, (tx) =>
        tx.$count(orderTable, eq(orderTable.id, order.id)),
      ),
    ]);
    expect([seen, own]).toEqual([0, 1]);
  });

  it("keeps each merchant's languages to itself", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const { status: created } = await mine.collections.post({
      handle: randomLowerString(),
      translations: named("épices douces"),
    });
    expect(created).toBe(201);
    const [added, alsoAdded] = await Promise.all([
      theirs.locales.post({ code: "en" }),
      mine.locales.post({ code: "en" }),
    ]);
    expect([added.status, alsoAdded.status]).toEqual([201, 201]);
    const [enabled, blocked] = await Promise.all([
      theirs.locales({ code: "en" }).patch({ enabled: true }),
      mine.locales({ code: "en" }).patch({ enabled: true }),
    ]);
    expect(enabled.data).toEqual({
      code: "en",
      enabled: true,
      isDefault: false,
    });
    expect(blocked.error).toMatchObject({
      status: 409,
      value: { code: "LOCALE_INCOMPLETE" },
    });
    const [{ data: theirLocales }, { data: myLocales }] = await Promise.all([
      theirs.locales.get(),
      mine.locales.get(),
    ]);
    expect(theirLocales).toContainEqual({
      code: "en",
      enabled: true,
      isDefault: false,
    });
    expect(myLocales).toContainEqual({
      code: "en",
      enabled: false,
      isDefault: false,
    });
  });
});
