import { describe, expect, test } from "bun:test";

import { env } from "@rechop/server/lib/env";
import { OAUTH_PAGES } from "@rechop/server/oauth-pages";
import { auth } from "@rechop/server/plugins/auth.plugin";
import { symmetricDecrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";

import { sessionTable } from "../drizzle/schema";
import { testDb } from "./setup";
import { browserOn, comeBackFromGoogle } from "./utils/browser";
import {
  expectDefined,
  mockStripe,
  randomLowerString,
  shopOrigin,
} from "./utils/helper";

const dashboard = new URL(env.BETTER_AUTH_URL).origin;

await mockStripe();

const sessionOf = async (
  browser: ReturnType<typeof browserOn>,
  origin: string,
) => {
  const response = await browser.send(`${origin}/api/auth/get-session`);
  return (await response.json()) as { user: { email: string } } | null;
};

const codeFor = async (userId: string) => {
  const row = await testDb.db.query.twoFactor.findFirst({ where: { userId } });
  expectDefined(row);
  const { secret } = await auth.$context;
  const { code } = await auth.api.generateTOTP({
    body: { secret: await symmetricDecrypt({ key: secret, data: row.secret }) },
  });
  return code;
};

const protectedAccount = async (origin: string) => {
  const google = {
    callbackURL: `${origin}/fr/account?tab=orders`,
    email: `${randomLowerString()}@example.com`,
    sub: randomLowerString(20),
  };
  const browser = browserOn(origin);
  const { landed } = await comeBackFromGoogle(browser, google);
  expect(landed).toBe(google.callbackURL);
  const user = await testDb.db.query.user.findFirst({
    where: { email: google.email },
  });
  expectDefined(user);
  expect((await browser.post("/two-factor/enable", {})).status).toBe(200);
  const confirmed = await browser.post("/two-factor/verify-totp", {
    code: await codeFor(user.id),
  });
  expect(confirmed.status).toBe(200);
  await testDb.db.delete(sessionTable).where(eq(sessionTable.userId, user.id));
  return { google, userId: user.id };
};

describe.concurrent("Google sign-in to an account with two-factor", () => {
  test.each([
    ["the dashboard", dashboard, false],
    ["a shop", shopOrigin, true],
  ])(
    "asks for the code on %s, then opens the session",
    async (_, origin, viaDashboard) => {
      const { google, userId } = await protectedAccount(origin);
      const browser = browserOn(origin);

      const { landed, proxied } = await comeBackFromGoogle(browser, google);

      expect(proxied).toBe(viaDashboard);
      expect(landed).toBe(
        `${origin}${OAUTH_PAGES.twoFactor}?${new URLSearchParams({ returnTo: "/fr/account?tab=orders" })}`,
      );
      expect(browser.cookie()).not.toContain("session_token");
      expect(browser.cookie()).not.toContain("session_data");
      expect(await sessionOf(browser, origin)).toBeNull();
      expect(
        await testDb.db.$count(sessionTable, eq(sessionTable.userId, userId)),
      ).toBe(0);

      const refused = await browser.post("/two-factor/verify-totp", {
        code: "not a code",
      });
      expect(refused.status).toBe(401);
      expect(await sessionOf(browser, origin)).toBeNull();

      const verified = await browser.post("/two-factor/verify-totp", {
        code: await codeFor(userId),
        trustDevice: true,
      });
      expect(verified.status).toBe(200);
      expect(await sessionOf(browser, origin)).toMatchObject({
        user: { email: google.email },
      });

      await browser.post("/sign-out", {});
      expect(await sessionOf(browser, origin)).toBeNull();
      const again = await comeBackFromGoogle(browser, google);
      expect(again.landed).toBe(google.callbackURL);
      expect(await sessionOf(browser, origin)).toMatchObject({
        user: { email: google.email },
      });
    },
  );

  test("keeps the signed request of an agent for the page that asks for the code", async () => {
    const { google } = await protectedAccount(dashboard);
    const { landed } = await comeBackFromGoogle(browserOn(dashboard), {
      ...google,
      callbackURL: `${dashboard}/signin/continue?client_id=agent&sig=signed`,
    });
    expect(landed).toBe(
      `${dashboard}${OAUTH_PAGES.twoFactor}?client_id=agent&sig=signed`,
    );
  });
});

test("answers nothing on the former address of the Google callback", async () => {
  const response = await browserOn(dashboard).send(
    `${dashboard}/api/auth/oauth-proxy-callback?callbackURL=/`,
  );
  expect(response.status).toBe(404);
});
