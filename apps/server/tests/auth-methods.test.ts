import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { env } from "@rechop/server/lib/env";
import { accountRouter } from "@rechop/server/modules/account";
import { customerRouter } from "@rechop/server/modules/customers";
import { locationRouter } from "@rechop/server/modules/locations";
import { ORGANIZATION_HEADER } from "@rechop/server/modules/organizations/constants";
import { auth, authHandler } from "@rechop/server/plugins/auth.plugin";
import { symmetricDecrypt } from "better-auth/crypto";
import { and, eq } from "drizzle-orm";

import { locationTable, memberTable, userTable } from "../drizzle/schema";
import { testDb } from "./setup";
import { COMPROMISED_PASSWORD, lastEmailTo } from "./utils/auth-services";
import {
  createSession,
  createSessionCookie,
  expectDefined,
  mockStripe,
  randomLowerString,
  shopOrigin,
  slugOf,
  verifyEmail,
} from "./utils/helper";

const password = "a-long-unique-test-passphrase";
const dashboard = new URL(env.DASHBOARD_URL).origin;
const OTP = /\b\d{6}\b/u;
const MAGIC_LINK = /href="(?<link>[^"]*magic-link\/verify[^"]*)"/u;
const VERIFY_LINK = /href="(?<link>[^"]*verify-email[^"]*)"/u;
const STATE_COOKIE = /better-auth\.state=(?<id>[^.;]+)/u;

const signedInUser = async () => {
  const email = `${randomLowerString()}@example.com`;
  const { user } = await auth.api.createUser({
    body: { email, password, name: "Test User" },
  });
  await verifyEmail(testDb, user.id);
  const { headers } = await auth.api.signInEmail({
    body: { email, password },
    returnHeaders: true,
  });
  const cookie = headers
    .getSetCookie()
    .map((value) => value.split(";")[0])
    .join("; ");
  return { email, headers: new Headers({ cookie }), userId: user.id };
};

const userRow = async (id: string) =>
  await testDb.db.query.user.findFirst({ where: { id } });

const enableTwoFactor = async ({
  headers,
  userId,
}: Awaited<ReturnType<typeof signedInUser>>) => {
  await auth.api.enableTwoFactor({ body: { password }, headers });
  const row = await testDb.db.query.twoFactor.findFirst({
    where: { userId },
  });
  expectDefined(row);
  const { secret } = await auth.$context;
  const { code } = await auth.api.generateTOTP({
    body: {
      secret: await symmetricDecrypt({ key: secret, data: row.secret }),
    },
  });
  await auth.api.verifyTOTP({ body: { code }, headers });
};

await mockStripe();

describe.concurrent("auth methods", () => {
  test("signs in with an emailed code and records the method", async () => {
    const { email } = await signedInUser();
    await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });
    const otp = lastEmailTo(email)?.html.match(OTP)?.[0];
    expectDefined(otp);

    const { user } = await auth.api.signInEmailOTP({ body: { email, otp } });

    expect(await userRow(user.id)).toMatchObject({
      lastLoginMethod: "email-otp",
    });
  });

  test("signs in with a magic link", async () => {
    const { email } = await signedInUser();
    await auth.api.signInMagicLink({
      body: { email, callbackURL: "/" },
      headers: new Headers(),
    });
    const link = lastEmailTo(email)?.html.match(MAGIC_LINK)?.groups?.link;
    expectDefined(link);

    const response = await auth.handler(
      new Request(link.replaceAll("&amp;", "&")),
    );

    expect(response.status).toBe(302);
    expect(
      response.headers
        .getSetCookie()
        .some((cookie) => cookie.includes("session_token=")),
    ).toBe(true);
  });

  test("asks for the authenticator code once two-factor is enabled", async () => {
    const user = await signedInUser();
    const { email, userId } = user;

    await enableTwoFactor(user);

    expect(await userRow(userId)).toMatchObject({ twoFactorEnabled: true });
    expect(
      await auth.api.signInEmail({ body: { email, password } }),
    ).toMatchObject({ twoFactorRedirect: true });
  });

  test("refuses an email code or link to an account with two-factor", async () => {
    const user = await signedInUser();
    await enableTwoFactor(user);
    const { email } = user;
    const refused = { body: { code: "TWO_FACTOR_REQUIRED" } };

    await expect(
      auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } }),
    ).rejects.toMatchObject(refused);
    await expect(
      auth.api.signInEmailOTP({ body: { email, otp: "000000" } }),
    ).rejects.toMatchObject(refused);
    await expect(
      auth.api.signInMagicLink({
        body: { email, callbackURL: "/" },
        headers: new Headers(),
      }),
    ).rejects.toMatchObject(refused);
    expect(lastEmailTo(email)).toBeUndefined();
  });

  test("creates no account from an email code", async () => {
    const email = `${randomLowerString()}@example.com`;

    await auth.api.sendVerificationOTP({ body: { email, type: "sign-in" } });

    expect(lastEmailTo(email)).toBeUndefined();
    await expect(
      auth.api.signInEmailOTP({ body: { email, otp: "000000" } }),
    ).rejects.toMatchObject({ body: { code: "INVALID_OTP" } });
    expect(
      await testDb.db.query.user.findFirst({ where: { email } }),
    ).toBeUndefined();
  });

  test("rejects a password that Have I Been Pwned reports as leaked", async () => {
    await expect(
      auth.api.createUser({
        body: {
          email: `${randomLowerString()}@example.com`,
          password: COMPROMISED_PASSWORD,
          name: "Leaked",
        },
      }),
    ).rejects.toMatchObject({ body: { code: "PASSWORD_COMPROMISED" } });
  });

  test("resends the verification link when an unverified customer signs in", async () => {
    const email = `${randomLowerString()}@example.com`;
    await auth.api.createUser({
      body: { email, password, name: "Unverified" },
    });

    await expect(
      auth.api.signInEmail({ body: { email, password } }),
    ).rejects.toMatchObject({ body: { code: "EMAIL_NOT_VERIFIED" } });
    expect(lastEmailTo(email)).toMatchObject({
      subject: "Rechop - Confirm your email address",
    });
  });

  test("sends no verification link on a wrong password", async () => {
    const email = `${randomLowerString()}@example.com`;
    await auth.api.createUser({
      body: { email, password, name: "Unverified" },
    });

    await expect(
      auth.api.signInEmail({ body: { email, password: "a-wrong-passphrase" } }),
    ).rejects.toMatchObject({ body: { code: "INVALID_EMAIL_OR_PASSWORD" } });
    expect(lastEmailTo(email)).toBeUndefined();
  });

  test("links emails to the dashboard the account signed up on, and signs nobody up from another site", async () => {
    const signUp = async (origin: string) => {
      const email = `${randomLowerString()}@example.com`;
      const { status } = await authHandler(
        new Request("http://api.internal/api/auth/sign-up/email", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            origin,
            [PUBLIC_ORIGIN_HEADER]: origin,
          },
          body: JSON.stringify({ email, password, name: "Merchant" }),
        }),
      );
      return {
        link: lastEmailTo(email)?.html.match(VERIFY_LINK)?.groups?.link,
        status,
      };
    };

    expect((await signUp(dashboard)).link).toStartWith(
      `${dashboard}/api/auth/verify-email?`,
    );
    expect(await signUp(shopOrigin)).toEqual({ link: undefined, status: 404 });
    expect(await signUp("https://evil.example")).toEqual({
      link: undefined,
      status: 404,
    });
  });

  test("brings a Google sign-in back to the dashboard it started on", async () => {
    const response = await authHandler(
      new Request("http://api.internal/api/auth/sign-in/social", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: dashboard,
          [PUBLIC_ORIGIN_HEADER]: dashboard,
        },
        body: JSON.stringify({
          provider: "google",
          callbackURL: `${dashboard}/compte`,
        }),
      }),
    );
    const state = response.headers.getSetCookie().join(";").match(STATE_COOKIE)
      ?.groups?.id;
    expectDefined(state);
    const row = await testDb.db.query.verification.findFirst({
      where: { identifier: `auth-state:${state}` },
    });
    expectDefined(row);

    expect(JSON.parse(row.value)).toMatchObject({
      callbackURL: `${dashboard}/api/auth/callback/google/oauth-proxy?callbackURL=${encodeURIComponent(`${dashboard}/compte`)}`,
    });
  });

  test("answers auth errors in the language the client asks for", async () => {
    const { email } = await signedInUser();
    const signIn = (language: string) =>
      auth.api.signInEmail({
        body: { email, password: "a-wrong-passphrase" },
        headers: new Headers({ "accept-language": language }),
      });

    await expect(signIn("fr-FR,fr;q=0.9")).rejects.toMatchObject({
      body: {
        code: "INVALID_EMAIL_OR_PASSWORD",
        message: "Email ou mot de passe invalide",
      },
    });
    await expect(signIn("de")).rejects.toMatchObject({
      body: {
        code: "INVALID_EMAIL_OR_PASSWORD",
        message: "Invalid email or password",
      },
    });
  });

  test("starts a passkey registration for a signed-in user", async () => {
    const { email, headers } = await signedInUser();

    const [options, passkeys] = await Promise.all([
      auth.api.generatePasskeyRegistrationOptions({ headers }),
      auth.api.listPasskeys({ headers }),
    ]);

    expect(options).toMatchObject({
      rp: { name: "Rechop" },
      user: { name: email },
    });
    expect(passkeys).toEqual([]);
  });

  test("records the password method on sign-in", async () => {
    const { userId } = await signedInUser();
    expect(await userRow(userId)).toMatchObject({ lastLoginMethod: "email" });
  });
});

describe.concurrent("session freshness", () => {
  test("refuses member routes to a member without two-factor", async () => {
    const { cookie } = await createSession(testDb, "member", {
      twoFactor: false,
    });
    const api = treaty(customerRouter, { headers: { cookie } });

    expect((await api.customers.get({ query: {} })).error).toMatchObject({
      status: 403,
      value: { code: "TWO_FACTOR_SETUP_REQUIRED" },
    });
  });

  test("a member removed from the organization loses access at once", async () => {
    const [owner, colleague] = await Promise.all([
      createSession(testDb, "member", { organization: "own" }),
      signedInUser(),
    ]);
    const organizationId = String(owner.organizationId);
    await auth.api.addMember({
      body: { userId: colleague.userId, organizationId, role: "member" },
    });
    await testDb.db
      .update(userTable)
      .set({ twoFactorEnabled: true })
      .where(eq(userTable.id, colleague.userId));
    await auth.api.setActiveOrganization({
      body: { organizationId },
      headers: colleague.headers,
    });
    const api = treaty(customerRouter, {
      headers: { cookie: colleague.headers.get("cookie") ?? "" },
    });
    expect((await api.customers.get({ query: {} })).status).toBe(200);

    await auth.api.removeMember({
      body: { memberIdOrEmail: colleague.email, organizationId },
      headers: { cookie: owner.cookie },
    });

    expect((await api.customers.get({ query: {} })).error).toMatchObject({
      status: 403,
      value: { code: "MEMBER_REQUIRED" },
    });
  });

  test("a member added after sign-in picks the organization before the dashboard", async () => {
    const [owner, colleague] = await Promise.all([
      createSession(testDb, "member", { organization: "own" }),
      signedInUser(),
    ]);
    const organizationId = String(owner.organizationId);
    await auth.api.addMember({
      body: { userId: colleague.userId, organizationId, role: "member" },
    });
    await testDb.db
      .update(userTable)
      .set({ twoFactorEnabled: true })
      .where(eq(userTable.id, colleague.userId));
    const api = treaty(customerRouter, {
      headers: { cookie: colleague.headers.get("cookie") ?? "" },
    });

    expect((await api.customers.get({ query: {} })).error).toMatchObject({
      status: 403,
      value: { code: "ACTIVE_ORGANIZATION_REQUIRED" },
    });

    await auth.api.setActiveOrganization({
      body: { organizationId },
      headers: colleague.headers,
    });
    expect((await api.customers.get({ query: {} })).status).toBe(200);
  });

  test("the organization a request names wins over the one of the session", async () => {
    const [member, named, stranger] = await Promise.all([
      createSession(testDb, "member", { organization: "own" }),
      createSession(testDb, "member", { organization: "own" }),
      createSession(testDb, "member", { organization: "own" }),
    ]);
    const [mine, theirs, closed] = await Promise.all(
      [member, named, stranger].map(({ organizationId }) =>
        slugOf(testDb, String(organizationId)),
      ),
    );
    await auth.api.addMember({
      body: {
        userId: member.userId,
        organizationId: String(named.organizationId),
        role: "member",
      },
    });
    const add = async (slug?: string) => {
      const { locations } = treaty(locationRouter, {
        headers: {
          cookie: member.cookie,
          ...(slug !== undefined && { [ORGANIZATION_HEADER]: slug }),
        },
      });
      const { data, error } = await locations.post({
        name: `lieu ${randomLowerString(8)}`,
      });
      if (error) {
        return error;
      }
      const [row] = await testDb.db
        .select({ organizationId: locationTable.organizationId })
        .from(locationTable)
        .where(eq(locationTable.id, data.id));
      return row?.organizationId;
    };

    expect(await add(theirs)).toBe(String(named.organizationId));
    expect(await add(mine)).toBe(String(member.organizationId));
    expect(await add()).toBe(String(member.organizationId));
    const refused = { status: 403, value: { code: "MEMBER_REQUIRED" } };
    const [notMember, unknown, empty] = [
      await add(closed),
      await add(randomLowerString(16)),
      await add(""),
    ];
    expect(notMember).toMatchObject(refused);
    expect(unknown).toMatchObject(refused);
    expect(empty).toMatchObject(refused);
  });

  test("a new sign-in resumes the organization used last", async () => {
    const { email, userId } = await signedInUser();
    const [first, second] = await Promise.all(
      ["first", "second"].map((name) =>
        auth.api.createOrganization({
          body: { name, slug: randomLowerString(16), userId },
        }),
      ),
    );
    expectDefined(first);
    expectDefined(second);
    const signIn = async () => {
      const { headers } = await auth.api.signInEmail({
        body: { email, password },
        returnHeaders: true,
      });
      return new Headers({
        cookie: headers
          .getSetCookie()
          .map((value) => value.split(";")[0])
          .join("; "),
      });
    };

    const fresh = await signIn();
    const active = (await auth.api.getSession({ headers: fresh }))?.session
      .activeOrganizationId;
    expect([first.id, second.id]).toContain(String(active));
    const other = active === first.id ? second : first;

    await auth.api.setActiveOrganization({
      body: { organizationId: other.id },
      headers: fresh,
    });
    expect(
      (await auth.api.getSession({ headers: await signIn() }))?.session,
    ).toMatchObject({ activeOrganizationId: other.id });
  });

  test("a banned owner can no longer change the organization", async () => {
    const [owner, colleague, staff] = await Promise.all([
      createSession(testDb, "member", { organization: "own" }),
      signedInUser(),
      createSession(testDb, "customer", { role: "admin" }),
    ]);
    const organizationId = String(owner.organizationId);
    await auth.api.addMember({
      body: { userId: colleague.userId, organizationId, role: "member" },
    });
    await auth.api.banUser({
      body: { userId: owner.userId },
      headers: { cookie: staff.cookie },
    });

    const response = await authHandler(
      new Request("http://api.internal/api/auth/organization/remove-member", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          origin: "http://localhost:5174",
          cookie: owner.cookie,
        },
        body: JSON.stringify({
          memberIdOrEmail: colleague.email,
          organizationId,
        }),
      }),
    );

    expect(response.status).toBe(401);
    expect(
      await testDb.db.$count(
        memberTable,
        and(
          eq(memberTable.userId, colleague.userId),
          eq(memberTable.organizationId, organizationId),
        ),
      ),
    ).toBe(1);
  });

  test("limits sign-ins by the address the edge saw, whatever the client forwards", async () => {
    const attempt = async (address: string, forged: string) => {
      const { status } = await authHandler(
        new Request("http://api.internal/api/auth/sign-in/email", {
          method: "POST",
          headers: {
            "content-type": "application/json",
            "cf-connecting-ip": address,
            "x-forwarded-for": forged,
          },
          body: JSON.stringify({ email: "nobody@example.com", password }),
        }),
      );
      return status;
    };
    const attacker = await Promise.all(
      [1, 2, 3, 4].map((last) => attempt("203.0.113.40", `198.51.100.${last}`)),
    );
    expect(attacker.toSorted()).toEqual([401, 401, 401, 429]);
    expect(await attempt("203.0.113.41", "198.51.100.1")).toBe(401);
  });

  test("a sign-in after signing out resumes the organization used last", async () => {
    const { email, headers, userId } = await signedInUser();
    const [first, second] = await Promise.all(
      ["first", "second"].map((name) =>
        auth.api.createOrganization({
          body: { name, slug: randomLowerString(16), userId },
        }),
      ),
    );
    expectDefined(first);
    expectDefined(second);
    const session = await auth.api.getSession({ headers });
    const other =
      session?.session.activeOrganizationId === first.id ? second : first;
    await auth.api.setActiveOrganization({
      body: { organizationId: other.id },
      headers,
    });
    await auth.api.signOut({ headers });

    const { headers: signedIn } = await auth.api.signInEmail({
      body: { email, password },
      returnHeaders: true,
    });
    const cookie = signedIn
      .getSetCookie()
      .map((value) => value.split(";")[0])
      .join("; ");

    expect(
      (await auth.api.getSession({ headers: new Headers({ cookie }) }))
        ?.session,
    ).toMatchObject({ activeOrganizationId: other.id });
  });

  test("a banned account loses access at once", async () => {
    const cookie = await createSessionCookie(testDb, "customer");
    const { account } = treaty(accountRouter, { headers: { cookie } });
    expect((await account.export.get()).status).toBe(200);
    const session = await auth.api.getSession({ headers: { cookie } });
    expectDefined(session);

    const staff = await createSession(testDb, "customer", { role: "admin" });
    await auth.api.banUser({
      body: { userId: session.user.id },
      headers: { cookie: staff.cookie },
    });

    expect((await account.export.get()).status).toBe(401);
  });
});
