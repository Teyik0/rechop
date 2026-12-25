import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { env } from "@rechop/server/lib/env";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { platformRouter } from "@rechop/server/modules/platform";
import { auth, authHandler } from "@rechop/server/plugins/auth.plugin";
import { eq } from "drizzle-orm";

import { sessionTable, userTable } from "../drizzle/schema";
import { testDb } from "./setup";
import { googleCode, lastEmailTo } from "./utils/auth-services";
import {
  createSession,
  expectDefined,
  LOCALE,
  mockStripe,
  randomLowerString,
  shopOrigin,
} from "./utils/helper";

const password = "a-long-unique-test-passphrase";
const APPROVAL_LINK = /href="(?<link>[^"]*verify-email[^"]*)"/u;
const MAGIC_LINK = /href="(?<link>[^"]*magic-link\/verify[^"]*)"/u;
const INVITATION_LINK = /href="(?<link>[^"]*\/invitation\/[^"]*)"/u;
const PROXIED_CALLBACK = "/oauth-proxy";
const dashboard = new URL(env.DASHBOARD_URL).origin;

await mockStripe();
const admin = await createSession(testDb, "customer", {
  role: "admin",
  twoFactor: true,
});
const { platform } = treaty(platformRouter, {
  headers: { cookie: admin.cookie },
});

let caller = 0;
const newCallerAddress = () => {
  caller += 1;
  return `198.20.${Math.floor(caller / 250)}.${(caller % 250) + 1}`;
};

const cookiesOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((one) => one.split(";")[0])
    .join("; ");

const browserOn = (origin: string | undefined) => {
  let cookie = "";
  const send = async (url: string, body?: object) => {
    const headers = new Headers({
      cookie,
      origin: origin ?? env.BETTER_AUTH_URL,
      "content-type": "application/json",
      "cf-connecting-ip": newCallerAddress(),
    });
    if (origin) {
      headers.set(PUBLIC_ORIGIN_HEADER, new URL(url).origin);
    }
    const response = await authHandler(
      new Request(url, {
        body: body && JSON.stringify(body),
        headers,
        method: body ? "POST" : "GET",
        redirect: "manual",
      }),
    );
    cookie = [cookie, cookiesOf(response)].filter(Boolean).join("; ");
    return response;
  };
  const post = (path: string, body: object) =>
    send(`${origin ?? env.BETTER_AUTH_URL}/api/auth${path}`, body);
  return { cookie: () => cookie, post, send };
};

const newEmail = () => `${randomLowerString()}@example.com`;

const signUpByEmail = async (origin: string | undefined) => {
  const email = newEmail();
  const browser = browserOn(origin);
  const { status } = await browser.post("/sign-up/email", {
    email,
    name: "Noé Castel",
    password,
  });
  expect(status).toBe(200);
  return { browser, email };
};

const locationOf = (response: Response) => {
  expect(response.status).toBe(302);
  return String(response.headers.get("location"));
};

const signUpWithGoogle = async (origin: string) => {
  const email = newEmail();
  const browser = browserOn(origin);
  const callbackURL = `${origin}/welcome`;
  const started = await browser.post("/sign-in/social", {
    provider: "google",
    callbackURL,
  });
  const consent = new URL(((await started.json()) as { url: string }).url);
  const callback = new URL(String(consent.searchParams.get("redirect_uri")));
  callback.searchParams.set(
    "code",
    googleCode({
      email,
      email_verified: true,
      name: "Noé Castel",
      sub: randomLowerString(20),
    }),
  );
  callback.searchParams.set("state", String(consent.searchParams.get("state")));
  const registered = locationOf(await browser.send(callback.href));
  const landed = registered.includes(PROXIED_CALLBACK)
    ? locationOf(await browser.send(registered))
    : registered;
  expect(landed).toBe(callbackURL);
  return { email, proxied: registered.includes(PROXIED_CALLBACK) };
};

const accountOf = async (email: string) => {
  const account = await testDb.db.query.user.findFirst({ where: { email } });
  expectDefined(account);
  return account;
};

const listed = async (email: string) => {
  const { data, error } = await platform.users.get();
  expect(error).toBeNull();
  return data?.find((user) => user.email === email);
};

const sheetOf = async (email: string) => {
  const { id } = await accountOf(email);
  return await platform.users({ id }).get();
};

const expectHidden = async (email: string) => {
  expect((await accountOf(email)).fromDashboard).toBe(false);
  expect(await listed(email)).toBeUndefined();
  expect((await sheetOf(email)).error).toMatchObject({
    status: 404,
    value: { code: "USER_NOT_FOUND" },
  });
};

const expectProspect = async (email: string) => {
  expect(await listed(email)).toMatchObject({
    name: "Noé Castel",
    organizations: [],
    admin: false,
    blocked: false,
  });
  expect((await sheetOf(email)).data).toMatchObject({ fromDashboard: true });
};

describe.concurrent("where an account signed up", () => {
  test("lists a sign-up from the dashboard, by email or with Google", async () => {
    const [byEmail, byGoogle] = await Promise.all([
      signUpByEmail(dashboard),
      signUpWithGoogle(dashboard),
    ]);
    await expectProspect(byEmail.email);
    expect(await listed(byEmail.email)).toMatchObject({
      emailVerified: false,
      lastSeenAt: null,
    });
    await expectProspect(byGoogle.email);
    expect(await listed(byGoogle.email)).toMatchObject({
      emailVerified: true,
      lastSeenAt: expect.any(Date),
    });
    expect((await sheetOf(byGoogle.email)).data).toMatchObject({
      lastLoginMethod: "google",
    });
  });

  test("never shows a buyer who signed up on a shop, by email or with Google", async () => {
    const [byEmail, byGoogle] = await Promise.all([
      signUpByEmail(shopOrigin),
      signUpWithGoogle(shopOrigin),
    ]);
    expect(byGoogle.proxied).toBe(true);
    await expectHidden(byEmail.email);
    await expectHidden(byGoogle.email);
  });

  test("counts an unknown origin as a buyer, even if the body says otherwise", async () => {
    const claimed = newEmail();
    const [unknown, untrusted] = await Promise.all([
      signUpByEmail(undefined),
      signUpByEmail("https://evil.example"),
      browserOn(shopOrigin).post("/sign-up/email", {
        email: claimed,
        name: "Buyer",
        password,
        fromDashboard: true,
      }),
    ]);
    await expectHidden(unknown.email);
    await expectHidden(untrusted.email);
    await expectHidden(claimed);
  });

  test("keeps a buyer hidden after a sign-in on the dashboard", async () => {
    const buyer = await signUpByEmail(shopOrigin);
    await testDb.db
      .update(userTable)
      .set({ emailVerified: true })
      .where(eq(userTable.email, buyer.email));
    const signedIn = await browserOn(dashboard).post("/sign-in/email", {
      email: buyer.email,
      password,
    });
    expect(signedIn.status).toBe(200);
    await expectHidden(buyer.email);
  });

  test("creates no account from an emailed code or link", async () => {
    const email = newEmail();
    const browser = browserOn(dashboard);
    await Promise.all([
      browser.post("/sign-in/magic-link", { email, callbackURL: "/" }),
      browser.post("/email-otp/send-verification-otp", {
        email,
        type: "sign-in",
      }),
    ]);
    const refused = await browser.post("/sign-in/email-otp", {
      email,
      otp: "000000",
    });
    expect(refused.status).toBe(400);
    const link = lastEmailTo(email)?.html.match(MAGIC_LINK)?.groups?.link;
    expectDefined(link);
    const opened = await browser.send(link.replaceAll("&amp;", "&"));
    expect(locationOf(opened)).toContain("error=");
    expect(
      await testDb.db.query.user.findFirst({ where: { email } }),
    ).toBeUndefined();
  });

  test("tells no session where its account signed up", async () => {
    const { browser, email } = await signUpByEmail(dashboard);
    const link = lastEmailTo(email)?.html.match(APPROVAL_LINK)?.groups?.link;
    expectDefined(link);
    await browser.send(link.replaceAll("&amp;", "&"));
    const session = await browser.send(`${dashboard}/api/auth/get-session`);
    const body = await session.json();
    expect(body).toMatchObject({ user: { email } });
    expect(JSON.stringify(body)).not.toContain("fromDashboard");
  });
});

describe.concurrent("who the platform lists", () => {
  test("follows a prospect until its store opens", async () => {
    const { email } = await signUpByEmail(dashboard);
    await testDb.db
      .update(userTable)
      .set({ emailVerified: true })
      .where(eq(userTable.email, email));
    const browser = browserOn(dashboard);
    await browser.post("/sign-in/email", { email, password });
    await expectProspect(email);

    const { data } = await treaty(organizationRouter, {
      headers: { cookie: browser.cookie() },
    }).organization.post({
      name: "Studio Argile",
      handle: `studio-${randomLowerString(10)}`,
      currency: "EUR",
      locale: LOCALE,
    });
    expectDefined(data);
    expect((await sheetOf(email)).data).toMatchObject({
      user: {
        organizations: [
          { id: data.organizationId, name: "Studio Argile", role: "owner" },
        ],
        twoFactorEnabled: false,
        lastSeenAt: expect.any(Date),
      },
      lastLoginMethod: "email",
      blockReason: null,
    });
  });

  test("lists an invited colleague, and links it from the merchant's team", async () => {
    const owner = await createSession(testDb, "member", {
      organization: "own",
    });
    const organizationId = String(owner.organizationId);
    const email = newEmail();
    await auth.api.createInvitation({
      body: { email, organizationId, role: "member" },
      headers: { cookie: owner.cookie },
    });
    const link = lastEmailTo(email)?.html.match(INVITATION_LINK)?.groups?.link;
    expectDefined(link);
    const url = new URL(link.replaceAll("&amp;", "&"));
    const invitationId = url.pathname.split("/").at(-1);
    const proof = url.searchParams.get("proof");
    const browser = browserOn(dashboard);
    const signedUp = await browser.post("/sign-up/email", {
      email,
      name: "Hugo Blanc",
      password,
      invitationId,
      proof,
    });
    expect(signedUp.status).toBe(200);
    expect(await accountOf(email)).toMatchObject({
      emailVerified: true,
      fromDashboard: true,
    });
    await browser.post("/sign-in/email", { email, password });
    const joined = await browser.post("/organization/accept-invitation", {
      invitationId,
      proof,
    });
    expect(joined.status).toBe(200);

    const { data: merchant } = await platform
      .merchants({ id: organizationId })
      .get();
    const colleague = merchant?.members.find((one) => one.email === email);
    expectDefined(colleague);
    const { data } = await platform.users({ id: colleague.userId }).get();
    expect(data?.user).toMatchObject({
      name: "Hugo Blanc",
      organizations: [{ id: organizationId, role: "member" }],
    });
  });

  test("shows the Rechop team and a blocked account, with its reason", async () => {
    expect(await listed(admin.email)).toMatchObject({
      admin: true,
      organizations: [],
      twoFactorEnabled: true,
    });
    const member = await createSession(testDb, "member");
    await testDb.db
      .update(userTable)
      .set({ banned: true, banReason: "Fraud" })
      .where(eq(userTable.id, member.userId));
    expect((await sheetOf(member.email)).data).toMatchObject({
      user: { blocked: true },
      blockReason: "Fraud",
    });
    await testDb.db
      .update(userTable)
      .set({ banExpires: new Date(Date.now() - 1000) })
      .where(eq(userTable.id, member.userId));
    expect((await sheetOf(member.email)).data).toMatchObject({
      user: { blocked: false },
      blockReason: null,
    });
  });

  test("remembers when a signed-out member was last seen", async () => {
    const member = await createSession(testDb, "member");
    const before = await listed(member.email);
    expect(before?.lastSeenAt).toEqual(expect.any(Date));
    await testDb.db
      .delete(sessionTable)
      .where(eq(sessionTable.userId, member.userId));
    expect((await listed(member.email))?.lastSeenAt).toEqual(expect.any(Date));
  });

  test("answers 404 for an account that does not exist", async () => {
    const { error } = await platform.users({ id: "nobody" }).get();
    expect(error).toMatchObject({
      status: 404,
      value: { code: "USER_NOT_FOUND" },
    });
  });
});
