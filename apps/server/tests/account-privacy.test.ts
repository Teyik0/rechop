import { afterAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { env } from "@rechop/server/lib/env";
import { accountRouter } from "@rechop/server/modules/account";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { RECHOP_TERMS_VERSION } from "@rechop/server/modules/organizations/constants";
import { auth, authHandler } from "@rechop/server/plugins/auth.plugin";
import { eq } from "drizzle-orm";
import { initLogger } from "evlog";

import {
  accountTable,
  invitationTable,
  memberTable,
  sessionTable,
  userTable,
} from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import { lastEmailTo, sentEmails } from "./utils/auth-services";
import {
  createMember,
  createSession,
  createTestOrder,
  expectDefined,
  mockStripe,
  mockUtapi,
  runBlocked,
  shopOrigin,
} from "./utils/helper";
import { signInShopper } from "./utils/shoppers";

await mockUtapi();
const stripe = await mockStripe();
const logged: Record<string, unknown>[] = [];
initLogger({
  silent: true,
  drain: ({ event }) => {
    if (event.action === "account_deleted") {
      logged.push(event);
    }
  },
});
afterAll(() => initLogger({ enabled: false }));
afterAll(() => stripe.restore());

const dashboard = new URL(env.DASHBOARD_URL).origin;
const LINK = /href="(?<link>[^"]*\/account\/delete\?token=[^"]+)"/u;

const deleteUser = (
  cookie: string,
  body: { token?: string } = {},
  headers: Record<string, string> = {},
) =>
  authHandler(
    new Request("http://api.internal/api/auth/delete-user", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        cookie,
        origin: dashboard,
        [PUBLIC_ORIGIN_HEADER]: dashboard,
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );

const askedToken = async (
  { cookie, email }: { cookie: string; email: string },
  headers?: Record<string, string>,
) => {
  const response = await deleteUser(cookie, {}, headers);
  expect(response.status).toBe(200);
  const link = lastEmailTo(email)?.html.match(LINK)?.groups?.link;
  expectDefined(link);
  const url = new URL(link);
  expect(url.origin).toBe(dashboard);
  const token = url.searchParams.get("token");
  expectDefined(token);
  return token;
};

const usersLeft = (userId: string) =>
  testDb.db.$count(userTable, eq(userTable.id, userId));

describe("account deletion", () => {
  test("deletes the account, its sessions and its sign-in methods", async () => {
    const customer = await createSession(testDb, "customer");
    const { userId, email, cookie } = customer;
    const token = await askedToken(customer);
    expect(await usersLeft(userId)).toBe(1);

    const confirmed = await deleteUser(cookie, { token });

    expect(confirmed.status).toBe(200);
    expect(
      await Promise.all([
        usersLeft(userId),
        testDb.db.$count(sessionTable, eq(sessionTable.userId, userId)),
        testDb.db.$count(accountTable, eq(accountTable.userId, userId)),
      ]),
    ).toEqual([0, 0, 0]);
    const signIn = await auth.api.signInEmail({
      body: { email, password: "password" },
      asResponse: true,
    });
    expect(signIn.status).toBe(401);
    const { error } = await treaty(accountRouter, {
      headers: { cookie },
    }).account.export.get();
    expect(error).toMatchObject({ status: 401 });
  });

  test("a store never serves it: the accounts of the dashboard are deleted from the dashboard alone", async () => {
    const customer = await createSession(testDb, "customer");
    const response = await deleteUser(
      customer.cookie,
      {},
      { origin: shopOrigin, [PUBLIC_ORIGIN_HEADER]: shopOrigin },
    );
    expect(response.status).toBe(404);
    expect(await response.json()).toMatchObject({
      code: "ACCOUNTS_NOT_SERVED",
    });
    expect(lastEmailTo(customer.email)).toBeUndefined();
    expect(await usersLeft(customer.userId)).toBe(1);
  });

  test("logs each deletion once, with the id alone, and no refused one", async () => {
    const [leaving, refused] = await Promise.all([
      createSession(testDb, "customer"),
      createMember(testDb),
    ]);
    const responses = [
      await deleteUser(refused.cookie),
      await deleteUser(leaving.cookie, { token: await askedToken(leaving) }),
    ];
    expect(responses.map(({ status }) => status)).toEqual([409, 200]);
    await Bun.sleep(50);

    const events = logged.filter(({ userId }) => userId === leaving.userId);
    expect(events).toHaveLength(1);
    expect(JSON.stringify(events)).not.toContain(leaving.email);
    expect(logged.some(({ userId }) => userId === refused.user.id)).toBe(false);
  });

  test("forgets the invitations sent to its address", async () => {
    const [customer, { organizationId, user }] = await Promise.all([
      createSession(testDb, "customer"),
      createMember(testDb),
    ]);
    const sent = eq(invitationTable.email, customer.email);
    await testDb.db.insert(invitationTable).values({
      id: crypto.randomUUID(),
      organizationId,
      email: customer.email,
      role: "member",
      status: "accepted",
      inviterId: user.id,
      expiresAt: new Date(),
      createdAt: new Date(),
    });
    const { data } = await treaty(accountRouter, {
      headers: { cookie: customer.cookie },
    }).account.export.get();
    expect(data?.invitations).toMatchObject([{ status: "accepted" }]);

    const token = await askedToken(customer);
    expect((await deleteUser(customer.cookie, { token })).status).toBe(200);

    expect(await testDb.db.$count(invitationTable, sent)).toBe(0);
  });

  test("writes the email in the reader's language, in the name of Rechop", async () => {
    const [french, english] = await Promise.all([
      createSession(testDb, "customer"),
      createSession(testDb, "customer"),
    ]);
    await askedToken(french, { "accept-language": "fr" });
    await askedToken(english, { "accept-language": "en" });

    expect(lastEmailTo(french.email)?.subject).toEndWith(
      " - Confirmez la suppression de votre compte",
    );
    expect(lastEmailTo(english.email)?.subject).toEndWith(
      " - Confirm the deletion of your account",
    );
    expect(lastEmailTo(french.email)?.subject).toStartWith("Rechop");
  });

  test("refuses a member of a team, an only owner included, and one who joined since the email", async () => {
    const owner = await createMember(testDb);
    const joined = await createSession(testDb, "customer");
    const token = await askedToken(joined);
    await testDb.db.insert(memberTable).values({
      id: crypto.randomUUID(),
      organizationId: owner.organizationId,
      userId: joined.userId,
      role: "member",
      createdAt: new Date(),
    });

    const responses = await Promise.all([
      deleteUser(owner.cookie),
      deleteUser(joined.cookie, { token }),
    ]);

    for (const response of responses) {
      expect(response.status).toBe(409);
    }
    expect(
      await Promise.all(responses.map((response) => response.json())),
    ).toEqual([
      expect.objectContaining({ code: "ACCOUNT_IN_TEAM" }),
      expect.objectContaining({ code: "ACCOUNT_IN_TEAM" }),
    ]);
    expect(sentEmails.some(({ to }) => to.includes(owner.user.email))).toBe(
      false,
    );
    expect(await usersLeft(owner.user.id)).toBe(1);
    expect(await usersLeft(joined.userId)).toBe(1);
  });

  test("refuses the link of someone else, a made-up one and a signed-out browser", async () => {
    const [customer, other] = await Promise.all([
      createSession(testDb, "customer"),
      createSession(testDb, "customer"),
    ]);
    const token = await askedToken(customer);

    const statuses = [
      await deleteUser(customer.cookie, { token: "made-up" }),
      await deleteUser("", { token }),
      await deleteUser(other.cookie, { token }),
    ].map(({ status }) => status);

    expect(statuses).toEqual([404, 401, 404]);
    expect(await usersLeft(customer.userId)).toBe(1);
    expect(await usersLeft(other.userId)).toBe(1);
  });

  test("two confirmations at once delete the account once", async () => {
    const customer = await createSession(testDb, "customer");
    const token = await askedToken(customer);

    const responses = await Promise.all([
      deleteUser(customer.cookie, { token }),
      deleteUser(customer.cookie, { token }),
    ]);

    const statuses = responses.map(({ status }) => status).sort();
    expect(statuses[0]).toBe(200);
    expect(statuses[1]).toBeGreaterThanOrEqual(400);
    expect(statuses[1]).toBeLessThan(500);
    expect(await usersLeft(customer.userId)).toBe(0);
  });

  test("waits for a member being added, then refuses", async () => {
    const [customer, { organizationId }] = await Promise.all([
      createSession(testDb, "customer"),
      createMember(testDb),
    ]);
    const token = await askedToken(customer);

    const response = await runBlocked(
      testDb,
      (tx) =>
        tx.insert(memberTable).values({
          id: crypto.randomUUID(),
          organizationId,
          userId: customer.userId,
          role: "member",
          createdAt: new Date(),
        }),
      () => deleteUser(customer.cookie, { token }),
      () => Promise.resolve(),
    );

    expect(response.status).toBe(409);
    expect(await usersLeft(customer.userId)).toBe(1);
  });

  test("closes the raw link of Better Auth", async () => {
    const customer = await createSession(testDb, "customer");
    const token = await askedToken(customer);
    const response = await authHandler(
      new Request(
        `http://api.internal/api/auth/delete-user/callback?token=${token}`,
        { headers: { cookie: customer.cookie, origin: dashboard } },
      ),
    );

    expect(response.status).toBe(404);
    expect(await usersLeft(customer.userId)).toBe(1);
  });
});

describe("account export", () => {
  test("gives an account what the platform holds on it, nothing of a merchant's customers, and refuses a signed-out reader", async () => {
    const { cookie, email, userId } = await createSession(testDb, "customer");
    const shopper = await signInShopper({ storeId: spiceWorldStoreId });
    await createTestOrder(testDb, shopper.buyer, "PAID");
    const [mine, signedOut] = await Promise.all([
      treaty(accountRouter, { headers: { cookie } }).account.export.get(),
      treaty(accountRouter).account.export.get(),
    ]);

    expect(mine.response.headers.get("cache-control")).toBe(
      "private, no-store",
    );
    expect(mine.response.headers.get("content-disposition")).toBe(
      'attachment; filename="account-data.json"',
    );
    expect(mine.data).toMatchObject({
      account: { id: userId, email },
      apps: [],
      passkeys: [],
    });
    expect(mine.data?.sessions).toHaveLength(1);
    expect(mine.data?.signInMethods).toHaveLength(1);
    expect(mine.data).not.toHaveProperty("merchants");
    const text = JSON.stringify(mine.data);
    expect(text).not.toContain(shopper.email);
    expect(text).not.toContain(shopper.customerId);
    expect(text).not.toContain("password");
    expect(signedOut.error).toMatchObject({ status: 401 });
  });
});

describe("account export of a merchant's owner", () => {
  test("holds the versions of Rechop's terms the account accepted", async () => {
    const { cookie, organizationId } = await createSession(testDb, "member", {
      organization: "own",
    });
    expectDefined(organizationId);
    await treaty(organizationRouter, {
      headers: { cookie },
    }).organization.terms.post({ version: RECHOP_TERMS_VERSION });

    const { data } = await treaty(accountRouter, {
      headers: { cookie },
    }).account.export.get();

    expect(data?.termsAccepted).toEqual([
      {
        organization: expect.any(String),
        version: RECHOP_TERMS_VERSION,
        acceptedAt: expect.any(Date),
      },
    ]);
  });
});
