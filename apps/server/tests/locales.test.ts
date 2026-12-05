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

const unusedCodes = (Object.keys(LANGUAGES) as languageCode[]).filter(
  (code) => code !== LOCALE,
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
  it("lists the languages to anyone", async () => {
    const code = await newLocale();
    const { data, status } = await treaty(localeRouter).locales.get();
    expect(status).toBe(200);
    expect(data).toContainEqual(
      expect.objectContaining({
        code: LOCALE,
        searchConfig: "french",
        enabled: true,
      }),
    );
    expect(data).toContainEqual({
      code,
      searchConfig: LANGUAGES[code],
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
          ? { cookie: await createSessionCookie(testDb, "user") }
          : {},
    });
    const [created, edited] = await Promise.all([
      client.locales.post({ code: "en" }),
      client.locales({ code: LOCALE }).patch({ enabled: false }),
    ]);
    expect(created.status).toBe(expected);
    expect(edited.status).toBe(expected);
  });

  it("creates a language disabled", async () => {
    const code = unusedCodes.pop();
    expectDefined(code);
    const { data, status } = await api.locales.post({ code });
    expect(status).toBe(201);
    expect(data).toEqual({
      code,
      searchConfig: LANGUAGES[code],
      enabled: false,
      isDefault: false,
    });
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

  it.each([[{}], [{ searchConfig: "german" }]])(
    "rejects the edit %o",
    async (body) => {
      const { status } = await api
        .locales({ code: LOCALE })
        .patch(body as Parameters<ReturnType<typeof api.locales>["patch"]>[0]);
      expect(status).toBe(422);
    },
  );

  it("returns LOCALE_NOT_FOUND for a language not added", async () => {
    const { error } = await api
      .locales({ code: "ja" })
      .patch({ enabled: true });
    expect(error).toMatchObject({
      status: 404,
      value: { code: "LOCALE_NOT_FOUND" },
    });
  });

  it("enables and disables a language when nothing is left to translate", async () => {
    const code = await newLocale(true);
    const { data, status } = await api
      .locales({ code })
      .patch({ enabled: false });
    expect(status).toBe(200);
    expect(data).toEqual({
      code,
      searchConfig: LANGUAGES[code],
      enabled: false,
      isDefault: false,
    });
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
