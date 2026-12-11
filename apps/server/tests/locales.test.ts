import { describe, expect, it } from "bun:test";

import { treaty } from "@elysia/eden";
import { localeRouter } from "@spice-world/server/modules/locales";
import type { languageCode } from "@spice-world/server/modules/locales/model";
import { LANGUAGES } from "@spice-world/server/modules/locales/model";
import { eq } from "drizzle-orm";

import { localeTable } from "../drizzle/schema";
import { testDb } from "./setup";
import { createSessionCookie, expectDefined, LOCALE } from "./utils/helper";

const api = treaty(localeRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

const NOT_ADDED = "ar";
const unusedCodes = (Object.keys(LANGUAGES) as languageCode[]).filter(
  (code) => code !== LOCALE && code !== NOT_ADDED,
);

const newLocale = async (enabled = false) => {
  const code = unusedCodes.pop();
  expectDefined(code);
  const { status } = await api.locales.post({ code });
  expect(status).toBe(201);
  if (enabled) {
    const { status: enabledStatus } = await api
      .locales({ code })
      .patch({ enabled: true });
    expect(enabledStatus).toBe(200);
  }
  return code;
};

const defaults = async () =>
  await testDb.db
    .select({ code: localeTable.code })
    .from(localeTable)
    .where(eq(localeTable.isDefault, true));

describe.concurrent("Locales", () => {
  it("lists the live languages to anyone and every language to an admin", async () => {
    const [draft, live] = await Promise.all([newLocale(), newLocale(true)]);
    const [visitor, owner] = await Promise.all([
      treaty(localeRouter).locales.get(),
      api.locales.get(),
    ]);
    expect(visitor.status).toBe(200);
    expect(visitor.data).toContainEqual(
      expect.objectContaining({ code: LOCALE, enabled: true }),
    );
    expect(visitor.data).toContainEqual({
      code: live,
      enabled: true,
      isDefault: false,
    });
    expect(visitor.data?.map(({ code }) => code)).not.toContain(draft);
    expect(owner.data).toContainEqual({
      code: draft,
      enabled: false,
      isDefault: false,
    });
  });

  it.each([
    ["anonymous", 401],
    ["user", 403],
  ] as const)("refuses writes to %s", async (role, expected) => {
    const client = treaty(localeRouter, {
      headers:
        role === "user"
          ? { cookie: await createSessionCookie(testDb, "customer") }
          : {},
    });
    const [created, edited, removed] = await Promise.all([
      client.locales.post({ code: "en" }),
      client.locales({ code: LOCALE }).patch({ enabled: false }),
      client.locales({ code: LOCALE }).delete(),
    ]);
    expect(created.status).toBe(expected);
    expect(edited.status).toBe(expected);
    expect(removed.status).toBe(expected);
  });

  it("creates a language disabled", async () => {
    const code = unusedCodes.pop();
    expectDefined(code);
    const { data, status } = await api.locales.post({ code });
    expect(status).toBe(201);
    expect(data).toEqual({ code, enabled: false, isDefault: false });
  });

  it("rejects a language that already exists", async () => {
    const { error } = await api.locales.post({ code: LOCALE });
    expect(error).toMatchObject({
      status: 409,
      value: { code: "LOCALE_ALREADY_EXISTS" },
    });
  });

  it.each([
    [{ code: "FR" }],
    [{ code: "fra" }],
    [{ code: "iw" }],
    [{ code: "ja" }],
    [{ code: "en", searchConfig: "english" }],
  ])("rejects a language that is not offered %o", async (body) => {
    const { status } = await api.locales.post(
      body as Parameters<typeof api.locales.post>[0],
    );
    expect(status).toBe(422);
  });

  it("rejects an edit of the search configuration", async () => {
    const { status } = await api
      .locales({ code: LOCALE })
      .patch({ searchConfig: "german" } as never);
    expect(status).toBe(422);
  });

  it("changes nothing with an empty edit", async () => {
    const { data: before } = await api.locales.get();
    const { data, status } = await api.locales({ code: LOCALE }).patch({});
    expect(status).toBe(200);
    expect(before).toContainEqual(data);
  });

  it("returns LOCALE_NOT_FOUND for a language not added", async () => {
    const { error } = await api
      .locales({ code: NOT_ADDED })
      .patch({ enabled: true });
    expect(error).toMatchObject({
      status: 404,
      value: { code: "LOCALE_NOT_FOUND" },
    });
  });

  it("rejects a code that is not a supported language", async () => {
    const { error } = await api
      .locales({ code: "ja" })
      .patch({ enabled: true });
    expect(error).toMatchObject({ status: 422 });
  });

  it("enables and disables a language when nothing is left to translate", async () => {
    const code = await newLocale(true);
    const { data, status } = await api
      .locales({ code })
      .patch({ enabled: false });
    expect(status).toBe(200);
    expect(data).toEqual({ code, enabled: false, isDefault: false });
  });

  it("removes a language that is not live", async () => {
    const code = await newLocale();
    const { status } = await api.locales({ code }).delete();
    expect(status).toBe(200);

    const [{ data: listed }, again] = await Promise.all([
      api.locales.get(),
      api.locales({ code }).delete(),
    ]);
    expect(listed?.map((locale) => locale.code)).not.toContain(code);
    expect(again.error).toMatchObject({
      status: 404,
      value: { code: "LOCALE_NOT_FOUND" },
    });
  });

  it("refuses to remove a live language", async () => {
    const code = await newLocale(true);
    const results = await Promise.all(
      [code, LOCALE].map(
        async (live) => await api.locales({ code: live }).delete(),
      ),
    );
    for (const { error } of results) {
      expect(error).toMatchObject({
        status: 409,
        value: { code: "LOCALE_LIVE" },
      });
    }
  });

  it("refuses to make a disabled language the default", async () => {
    const code = await newLocale();
    const { error } = await api.locales({ code }).patch({ isDefault: true });
    expect(error).toMatchObject({
      status: 409,
      value: { code: "LOCALE_DISABLED" },
    });
    expect(await defaults()).not.toContainEqual({ code });
  });

  it("moves the default, keeps exactly one, and never disables it", async () => {
    const [first, second] = await Promise.all([
      newLocale(true),
      newLocale(true),
    ]);
    const { data: moved } = await api
      .locales({ code: first })
      .patch({ isDefault: true });
    expect(moved).toMatchObject({ code: first, isDefault: true });
    expect(await defaults()).toEqual([{ code: first }]);

    const { error } = await api
      .locales({ code: first })
      .patch({ enabled: false });
    expect(error).toMatchObject({
      status: 409,
      value: { code: "LOCALE_IS_DEFAULT" },
    });

    const raced = await Promise.all(
      [second, LOCALE, first].map(
        async (code) => await api.locales({ code }).patch({ isDefault: true }),
      ),
    );
    expect(raced.map(({ status }) => status)).toEqual([200, 200, 200]);
    expect(await defaults()).toHaveLength(1);

    const restored = await api
      .locales({ code: LOCALE })
      .patch({ isDefault: true });
    expect(restored.status).toBe(200);
    expect(await defaults()).toEqual([{ code: LOCALE }]);
  });
});
