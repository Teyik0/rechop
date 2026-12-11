import { describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { localeRouter } from "@spice-world/server/modules/locales";
import { lockLocales } from "@spice-world/server/modules/locales/helpers/queries";
import { and, eq } from "drizzle-orm";

import {
  collectionTable,
  collectionTranslationTable,
  localeTable,
} from "../drizzle/schema";
import { testDb } from "./setup";
import {
  createSessionCookie,
  LOCALE,
  randomLowerString,
  runBlocked,
} from "./utils/helper";

const api = treaty(localeRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

describe.concurrent("Enabling a language during a catalog write", () => {
  it("waits for a write that locked the languages before this one existed", async () => {
    const id = Bun.randomUUIDv7();
    const { error } = await runBlocked(
      testDb,
      async (tx) => {
        await lockLocales(tx);
        await testDb.db
          .insert(localeTable)
          .values({ code: "en", searchConfig: "english" });
        await tx
          .insert(collectionTable)
          .values({ id, handle: randomLowerString() });
        await tx.insert(collectionTranslationTable).values({
          collectionId: id,
          locale: LOCALE,
          name: randomLowerString(),
        });
      },
      () => api.locales({ code: "en" }).patch({ enabled: true }),
      async () =>
        expect(
          await testDb.db
            .select({ enabled: localeTable.enabled })
            .from(localeTable)
            .where(
              and(
                eq(localeTable.organizationId, testDb.shopOrganizationId),
                eq(localeTable.code, "en"),
              ),
            ),
        ).toEqual([{ enabled: false }]),
    );
    expect(error).toMatchObject({
      status: 409,
      value: { code: "LOCALE_INCOMPLETE" },
    });
  });
});
