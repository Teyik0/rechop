import { afterAll, describe, expect, spyOn, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { env } from "@rechop/server/lib/env";
import { customerRouter } from "@rechop/server/modules/customers";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { platformRouter } from "@rechop/server/modules/platform";
import { auth, authHandler } from "@rechop/server/plugins/auth.plugin";
import { symmetricDecrypt } from "better-auth/crypto";
import { eq } from "drizzle-orm";
import { log } from "evlog";

import {
  memberTable,
  sessionTable,
  twoFactorTable,
  userTable,
  verificationTable,
} from "../drizzle/schema";
import { testDb } from "./setup";
import { lastEmailTo, unreachable } from "./utils/auth-services";
import {
  createSession,
  expectDefined,
  inTurn,
  mockStripe,
  speakEnglish,
} from "./utils/helper";

const password = "password";
const MAGIC_LINK = /href="(?<link>[^"]*magic-link\/verify[^"]*)"/u;
const VERIFY_LINK = /href="(?<link>[^"]*verify-email[^"]*)"/u;
const OTP = /\b\d{6}\b/u;
const REASON = "Lost phone, called back on the number we had";
const reason = { reason: REASON };
const WITH_READ = {
  name: "agent",
  scopes: ["mcp:read" as const],
  expiresInDays: 7,
};
const BANNED = { status: 403, code: "BANNED_USER" };

await mockStripe();
const logged = spyOn(log, "info");
afterAll(() => logged.mockRestore());

const newAdmin = () =>
  createSession(testDb, "customer", { role: "admin", twoFactor: true });
const admin = await newAdmin();
const platformAs = (headers: Record<string, string>) =>
  treaty(platformRouter, { headers }).platform;
const platform = platformAs({ cookie: admin.cookie });

let caller = 0;
const send = async (path: string, body?: object, cookie = "") => {
  caller += 1;
  const response = await authHandler(
    new Request(new URL(path, `${env.BETTER_AUTH_URL}/api/auth/`).href, {
      method: body ? "POST" : "GET",
      headers: {
        cookie,
        "content-type": "application/json",
        origin: env.DASHBOARD_URL,
        "cf-connecting-ip": `198.21.${Math.floor(caller / 250)}.${(caller % 250) + 1}`,
      },
      body: body && JSON.stringify(body),
      redirect: "manual",
    }),
  );
  const text = await response.text();
  const value = (text.startsWith("{") ? JSON.parse(text) : {}) as {
    code?: string;
    twoFactorRedirect?: boolean;
  };
  return {
    status: response.status,
    code: value.code,
    twoFactorRedirect: value.twoFactorRedirect === true,
    location: response.headers.get("location"),
    cookie: response.headers
      .getSetCookie()
      .map((one) => one.split(";")[0])
      .join("; "),
  };
};

const signIn = (email: string, cookie = "") =>
  send("sign-in/email", { email, password }, cookie);

const codeOf = async (userId: string) => {
  const row = await testDb.db.query.twoFactor.findFirst({ where: { userId } });
  expectDefined(row);
  const { secret: key } = await auth.$context;
  const { code } = await auth.api.generateTOTP({
    body: { secret: await symmetricDecrypt({ key, data: row.secret }) },
  });
  return code;
};

const enableTwoFactor = async (userId: string, cookie: string) => {
  expect((await send("two-factor/enable", { password }, cookie)).status).toBe(
    200,
  );
  const verified = await send(
    "two-factor/verify-totp",
    { code: await codeOf(userId) },
    cookie,
  );
  expect(verified.status).toBe(200);
  return verified.cookie;
};

const organizationAs = (headers: Record<string, string>) =>
  treaty(organizationRouter, { headers }).organization;

const teamStatus = async (cookie: string) => {
  const { data, error } = await organizationAs({ cookie }).team.get();
  const { code } = (error?.value ?? {}) as { code?: string };
  return data ? 200 : (code ?? error?.status);
};

const keyStatus = async (key: string) =>
  (
    await customerRouter.handle(
      new Request("http://localhost/customers?take=1", {
        headers: { "x-api-key": key },
      }),
    )
  ).status;

const newOwner = async () => {
  const { email, organizationId, userId } = await createSession(
    testDb,
    "member",
    { organization: "own", twoFactor: false },
  );
  const cookie = await enableTwoFactor(userId, (await signIn(email)).cookie);
  const { data } = await organizationAs({ cookie })["api-keys"].post(WITH_READ);
  expectDefined(data);
  const owner = {
    cookie,
    email,
    key: data.key,
    organizationId: String(organizationId),
    userId,
  };
  expect(await teamStatus(cookie)).toBe(200);
  expect(await keyStatus(owner.key)).toBe(200);
  return owner;
};

const trustDevice = async ({
  email,
  userId,
}: Record<"email" | "userId", string>) =>
  (
    await send(
      "two-factor/verify-totp",
      { code: await codeOf(userId), trustDevice: true },
      (await signIn(email)).cookie,
    )
  ).cookie;

const trustedDevice = (userId: string) =>
  testDb.db.query.verification.findFirst({
    where: { identifier: { like: "trust-device-%" }, value: userId },
  });

const sessionsOf = (userId: string) =>
  testDb.db.$count(sessionTable, eq(sessionTable.userId, userId));

const openSession = async (userId: string) => {
  const session = await testDb.db.query.session.findFirst({
    where: { userId },
  });
  expectDefined(session);
  return session.id;
};

const loggedFor = (userId: string) =>
  logged.mock.calls.flatMap(([entry]) =>
    typeof entry === "object" && entry.userId === userId ? [entry] : [],
  );

const actionsOn = (id: string, team = platform) => [
  () => team.users({ id }).sessions.delete(),
  () => team.users({ id })["two-factor"].delete(reason),
  () => team.users({ id }).block.put(reason),
  () => team.users({ id }).block.delete(),
];

const problemsOf = async (actions: ReturnType<typeof actionsOn>) =>
  await Promise.all(
    actions.map(async (act) => {
      const { error } = await act();
      const { code } = (error?.value ?? {}) as { code?: string };
      return { status: error?.status, code };
    }),
  );

describe.concurrent("sign out everywhere", () => {
  test("closes every session, keeps the API key, and lets them back in", async () => {
    const owner = await newOwner();
    const { data } = await platform
      .users({ id: owner.userId })
      .sessions.delete();
    expect(data).toEqual({ id: owner.userId });

    expect(await sessionsOf(owner.userId)).toBe(0);
    expect(await teamStatus(owner.cookie)).toBe(401);
    expect(await keyStatus(owner.key)).toBe(200);
    expect(await signIn(owner.email)).toMatchObject({
      status: 200,
      twoFactorRedirect: true,
    });
    expect(loggedFor(owner.userId)).toMatchObject([
      { action: "user_signed_out", adminId: admin.userId },
    ]);
  });

  test("asks a trusted device for its code again", async () => {
    const owner = await newOwner();
    const again = await signIn(owner.email, await trustDevice(owner));
    expect(again).toMatchObject({ status: 200, twoFactorRedirect: false });

    await platform.users({ id: owner.userId }).sessions.delete();

    expect(await signIn(owner.email, again.cookie)).toMatchObject({
      twoFactorRedirect: true,
    });
    expect(await sessionsOf(owner.userId)).toBe(0);
  });
});

describe.concurrent("reset two-factor", () => {
  test("lets a member locked out back in, who sets it up again", async () => {
    const owner = await newOwner();
    const challenged = await signIn(owner.email);
    const { data } = await platform
      .users({ id: owner.userId })
      ["two-factor"].delete(reason);
    expect(data).toEqual({ emailed: true });

    expect(await teamStatus(owner.cookie)).toBe(401);
    expect(await keyStatus(owner.key)).toBe(401);
    expect(
      await send(
        "two-factor/verify-totp",
        { code: "000000" },
        challenged.cookie,
      ),
    ).toMatchObject({ status: 401 });
    const email = lastEmailTo(owner.email);
    expect(email?.subject).toBe(
      "Rechop - Votre double authentification a été réinitialisée",
    );
    expect(email?.html).not.toContain(REASON);

    const signedIn = await signIn(owner.email);
    expect(signedIn).toMatchObject({ status: 200, twoFactorRedirect: false });
    expect(await teamStatus(signedIn.cookie)).toBe("TWO_FACTOR_SETUP_REQUIRED");
    const cookie = await enableTwoFactor(owner.userId, signedIn.cookie);
    expect(await teamStatus(cookie)).toBe(200);
    expect(await keyStatus(owner.key)).toBe(200);
    expect(loggedFor(owner.userId)).toMatchObject([
      { action: "two_factor_reset", adminId: admin.userId, reason: REASON },
    ]);
  });

  test("writes in the main language of their team", async () => {
    const owner = await newOwner();
    await speakEnglish(owner.cookie);
    await platform.users({ id: owner.userId })["two-factor"].delete(reason);
    expect(lastEmailTo(owner.email)?.subject).toBe(
      "Rechop - Your two-factor authentication was reset",
    );
  });

  test("says when the email did not leave", async () => {
    const owner = await newOwner();
    unreachable.add(owner.email);
    const { data } = await platform
      .users({ id: owner.userId })
      ["two-factor"].delete(reason);
    expect(data).toEqual({ emailed: false });
    expect(
      (await platform.users({ id: owner.userId }).get()).data,
    ).toMatchObject({ user: { twoFactorEnabled: false } });
  });

  test("refuses an account that has none, and signs nobody out", async () => {
    const member = await createSession(testDb, "member", { twoFactor: false });
    const { error } = await platform
      .users({ id: member.userId })
      ["two-factor"].delete(reason);
    expect(error).toMatchObject({
      status: 409,
      value: { code: "TWO_FACTOR_NOT_ENABLED" },
    });
    expect(await sessionsOf(member.userId)).toBe(1);
    expect(lastEmailTo(member.email)).toBeUndefined();
  });
});

describe.concurrent("block", () => {
  test("closes the whole account until it is unblocked", async () => {
    const owner = await newOwner();
    await platform.users({ id: owner.userId }).block.put(reason);

    expect(await sessionsOf(owner.userId)).toBe(0);
    expect(await teamStatus(owner.cookie)).toBe(401);
    expect(await keyStatus(owner.key)).toBe(401);
    expect(await signIn(owner.email)).toMatchObject(BANNED);
    expect(
      (await platform.users({ id: owner.userId }).get()).data,
    ).toMatchObject({ user: { blocked: true }, blockReason: REASON });

    await platform.users({ id: owner.userId }).block.delete();

    expect(await keyStatus(owner.key)).toBe(200);
    expect(await teamStatus(owner.cookie)).toBe(401);
    expect(await signIn(owner.email)).toMatchObject({
      status: 200,
      twoFactorRedirect: true,
    });
    expect(
      (await platform.users({ id: owner.userId }).get()).data,
    ).toMatchObject({ user: { blocked: false }, blockReason: null });
    expect(loggedFor(owner.userId)).toMatchObject([
      { action: "user_blocked", adminId: admin.userId, reason: REASON },
      { action: "user_unblocked", adminId: admin.userId },
    ]);
  });

  test("refuses a link and a code emailed before the block", async () => {
    const member = await createSession(testDb, "member", { twoFactor: false });
    const { email, userId } = member;
    await send("sign-in/magic-link", {
      email,
      callbackURL: "/",
      errorCallbackURL: "/signin",
    });
    const link = lastEmailTo(email)?.html.match(MAGIC_LINK)?.groups?.link;
    expectDefined(link);
    await send("email-otp/send-verification-otp", { email, type: "sign-in" });
    const otp = lastEmailTo(email)?.html.match(OTP)?.[0];
    expectDefined(otp);

    await platform.users({ id: userId }).block.put(reason);

    const opened = await send(link.replaceAll("&amp;", "&"));
    expect(opened.status).toBe(302);
    expect(opened.location).toEndWith("/signin?error=BANNED_USER");
    expect(await send("sign-in/email-otp", { email, otp })).toMatchObject(
      BANNED,
    );
    expect(await sessionsOf(userId)).toBe(0);
  });

  test("sends the link that verifies an address to the sign-in page", async () => {
    const { email, userId } = await createSession(testDb, "member", {
      twoFactor: false,
    });
    await testDb.db
      .update(userTable)
      .set({ emailVerified: false })
      .where(eq(userTable.id, userId));
    await send("send-verification-email", { email, callbackURL: "/welcome" });
    const link = lastEmailTo(email)?.html.match(VERIFY_LINK)?.groups?.link;
    expectDefined(link);

    await platform.users({ id: userId }).block.put(reason);

    const opened = await send(link.replaceAll("&amp;", "&"));
    expect(opened.status).toBe(302);
    expect(opened.location).toEndWith("/oauth/signin?error=BANNED_USER");
    expect(await sessionsOf(userId)).toBe(0);
  });

  test("names the organizations left without another owner", async () => {
    const owner = await newOwner();
    const { data } = await platform.users({ id: owner.userId }).get();
    expect(data?.onlyOwnerOf).toEqual([`Shop ${owner.userId}`]);

    const colleague = await createSession(testDb, "customer");
    await testDb.db.insert(memberTable).values({
      id: crypto.randomUUID(),
      organizationId: owner.organizationId,
      userId: colleague.userId,
      role: "owner",
      createdAt: new Date(),
    });
    const sheets = await Promise.all(
      [owner, colleague].map(({ userId }) =>
        platform.users({ id: userId }).get(),
      ),
    );
    expect(sheets.map((sheet) => sheet.data?.onlyOwnerOf)).toEqual([[], []]);

    await platform.users({ id: colleague.userId }).block.put(reason);
    expect(
      (await platform.users({ id: owner.userId }).get()).data?.onlyOwnerOf,
    ).toEqual([`Shop ${owner.userId}`]);
  });
});

describe.concurrent("who may act, and on whom", () => {
  test("refuses any action on a Rechop admin, oneself included", async () => {
    const colleague = await newAdmin();
    const refused = { status: 403, code: "PLATFORM_ADMIN_PROTECTED" } as const;
    for (const { cookie, email, userId } of [admin, colleague]) {
      // biome-ignore lint/performance/noAwaitInLoops: one admin after the other
      expect(await problemsOf(actionsOn(userId))).toEqual(
        Array.from({ length: 4 }, () => refused),
      );
      expect(await sessionsOf(userId)).toBe(1);
      expect((await platformAs({ cookie }).users.get()).error).toBeNull();
      expect(lastEmailTo(email)).toBeUndefined();
    }
  });

  test("answers 404 for a buyer, whose account stays as it was", async () => {
    const buyer = await createSession(testDb, "customer", { twoFactor: true });
    const missing = { status: 404, code: "USER_NOT_FOUND" } as const;
    expect(
      await problemsOf([...actionsOn(buyer.userId), ...actionsOn("nobody")]),
    ).toEqual(Array.from({ length: 8 }, () => missing));
    expect(await sessionsOf(buyer.userId)).toBe(1);
    expect(
      await testDb.db.query.user.findFirst({ where: { id: buyer.userId } }),
    ).toMatchObject({ banned: false, twoFactorEnabled: true });
  });

  test("opens to a Rechop admin with two-factor only", async () => {
    const [owner, halfAdmin] = await Promise.all([
      newOwner(),
      createSession(testDb, "customer", { role: "admin" }),
    ]);
    const target = await createSession(testDb, "member");
    const refusals = await Promise.all(
      [
        ["cookie", ""],
        ["x-api-key", owner.key],
        ["cookie", owner.cookie],
        ["cookie", halfAdmin.cookie],
      ].map(async ([name = "", value = ""]) =>
        (
          await problemsOf(
            actionsOn(target.userId, platformAs({ [name]: value })),
          )
        ).map(({ status }) => status),
      ),
    );
    expect(refusals).toEqual([
      [401, 401, 401, 401],
      [401, 401, 401, 401],
      [403, 403, 403, 403],
      [403, 403, 403, 403],
    ]);
    expect(await sessionsOf(target.userId)).toBe(1);
  });

  test("asks for a reason", async () => {
    const member = await createSession(testDb, "member");
    const user = platform.users({ id: member.userId });
    const answers = await Promise.all(
      ["", "   ", "x".repeat(501), "a\u0000b"].flatMap((blank) => [
        user.block.put({ reason: blank }),
        user["two-factor"].delete({ reason: blank }),
      ]),
    );
    expect(answers.map(({ status }) => status)).toEqual(
      Array.from({ length: 8 }, () => 422),
    );
    expect(await sessionsOf(member.userId)).toBe(1);
  });
});

describe("a sign-in under way", () => {
  test.serial("opens no session once the account is blocked", async () => {
    const { email, userId } = await createSession(testDb, "member", {
      twoFactor: false,
    });
    const [blocked, signedIn] = await inTurn(
      testDb,
      sessionTable,
      await openSession(userId),
      () => platform.users({ id: userId }).block.put(reason),
      () => signIn(email),
    );
    expect(blocked.error).toBeNull();
    expect(signedIn.status).toBe(401);
    expect(await sessionsOf(userId)).toBe(0);
  });

  test.serial(
    "trusts no device whose sign-in began before the reset",
    async () => {
      const owner = await newOwner();
      const cookie = await trustDevice(owner);
      const trusted = await trustedDevice(owner.userId);
      expectDefined(trusted);
      const [, reset] = await inTurn(
        testDb,
        verificationTable,
        trusted.id,
        () => signIn(owner.email, cookie),
        () => platform.users({ id: owner.userId })["two-factor"].delete(reason),
      );
      expect(reset.error).toBeNull();
      expect(await sessionsOf(owner.userId)).toBe(0);
      expect(await trustedDevice(owner.userId)).toBeUndefined();
    },
  );

  test.serial(
    "opens no session with a code checked before the reset",
    async () => {
      const owner = await newOwner();
      const challenged = await signIn(owner.email);
      const code = await codeOf(owner.userId);
      const [reset, verified] = await inTurn(
        testDb,
        sessionTable,
        await openSession(owner.userId),
        () => platform.users({ id: owner.userId })["two-factor"].delete(reason),
        () => send("two-factor/verify-totp", { code }, challenged.cookie),
      );
      expect(reset.error).toBeNull();
      expect(verified.status).toBe(401);
      expect(await sessionsOf(owner.userId)).toBe(0);
      expect(
        await testDb.db.$count(
          twoFactorTable,
          eq(twoFactorTable.userId, owner.userId),
        ),
      ).toBe(0);
    },
  );
});
