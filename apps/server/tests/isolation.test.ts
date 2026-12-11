import { describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { collectionRouter } from "@spice-world/server/modules/collections";
import { localeRouter } from "@spice-world/server/modules/locales";
import { DrizzleQueryError, sql } from "drizzle-orm";

import { collectionTable } from "../drizzle/schema";
import { testDb } from "./setup";
import { APP_ROLE } from "./utils/db-manager";
import { createMember, named, randomLowerString } from "./utils/helper";

const appDb = async () => (await import("@spice-world/server/lib/db")).db;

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
