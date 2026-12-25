import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { env } from "@rechop/server/lib/env";
import { customerRouter } from "@rechop/server/modules/customers";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { CLOSED_ORGANIZATION_PATHS } from "@rechop/server/modules/organizations/constants";
import { auth, authHandler } from "@rechop/server/plugins/auth.plugin";
import { and, eq } from "drizzle-orm";

import {
  accountTable,
  apikeyTable,
  invitationTable,
  memberTable,
  organizationTable,
  sessionTable,
  storeTable,
  userTable,
} from "../drizzle/schema";
import { testDb } from "./setup";
import {
  lastEmailTo,
  sentEmails,
  UNREACHABLE_DOMAIN,
} from "./utils/auth-services";
import {
  createSession,
  createShop,
  expectDefined,
  mockStripe,
  randomLowerString,
  runBlocked,
} from "./utils/helper";

const password = "a-long-unique-test-passphrase";
const INVITATION_LINK = /href="(?<link>[^"]*\/invitation\/[^"]*)"/u;
const APPROVAL_LINK = /href="(?<link>[^"]*verify-email[^"]*)"/u;

let caller = 0;
const newCallerAddress = () => {
  caller += 1;
  return `198.18.${Math.floor(caller / 250)}.${(caller % 250) + 1}`;
};

const cookiesOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((one) => one.split(";")[0])
    .join("; ");

const post = async (
  path: string,
  body: object,
  { cookie = "", ...headers }: Record<string, string> = {},
) => {
  const response = await authHandler(
    new Request(`${env.BETTER_AUTH_URL}/api/auth${path}`, {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        origin: env.DASHBOARD_URL,
        "cf-connecting-ip": newCallerAddress(),
        ...headers,
      },
      body: JSON.stringify(body),
    }),
  );
  const text = await response.text();
  const value = (text ? JSON.parse(text) : null) as {
    code?: string;
    id?: string;
  } | null;
  return { status: response.status, value, cookie: cookiesOf(response) };
};

const organizationAs = (cookie: string) =>
  treaty(organizationRouter, { headers: { cookie } }).organization;

const newAddress = () => `${randomLowerString()}@example.com`;

const createOwner = async () => {
  const { cookie, organizationId, userId } = await createSession(
    testDb,
    "member",
    { organization: "own" },
  );
  return { cookie, organizationId: String(organizationId), userId };
};

const join = async (organizationId: string, role: "owner" | "member") => {
  const { cookie, userId } = await createSession(testDb, "customer", {
    twoFactor: true,
  });
  const member = await auth.api.addMember({
    body: { userId, organizationId, role },
  });
  await auth.api.setActiveOrganization({
    body: { organizationId },
    headers: new Headers({ cookie }),
  });
  return { cookie, userId, memberId: member.id };
};

const memberIdOf = async (cookie: string) => {
  const { data } = await organizationAs(cookie).team.get();
  expectDefined(data);
  const { me, members } = data;
  const mine = members.find(({ userId }) => userId === me.id);
  expectDefined(mine);
  return mine.id;
};

const ownersOf = (organizationId: string) =>
  testDb.db.$count(
    memberTable,
    and(
      eq(memberTable.organizationId, organizationId),
      eq(memberTable.role, "owner"),
    ),
  );

const invite = async (
  cookie: string,
  email = newAddress(),
  role: "owner" | "member" = "member",
) => {
  const { status, value } = await post(
    "/organization/invite-member",
    { email, role },
    { cookie },
  );
  expect({ status, value }).toMatchObject({ status: 200 });
  const href = lastEmailTo(email)?.html.match(INVITATION_LINK)?.groups?.link;
  expectDefined(href);
  const link = new URL(href.replaceAll("&amp;", "&"));
  return {
    email,
    id: String(value?.id),
    link,
    proof: String(link.searchParams.get("proof")),
  };
};

const accept = (cookie: string, invitationId: string, proof?: string) =>
  post("/organization/accept-invitation", { invitationId, proof }, { cookie });

const emailOf = async (userId: string) => {
  const account = await testDb.db.query.user.findFirst({
    where: { id: userId },
  });
  expectDefined(account);
  return account.email;
};

const KEY = { name: "agent", scopes: ["mcp:read" as const], expiresInDays: 7 };

const publicInvitations = treaty(organizationRouter).organization.invitations;

const signUp = async ({
  email,
  id,
  proof,
}: {
  email: string;
  id: string;
  proof: string;
}) => {
  await post("/sign-up/email", {
    email,
    password,
    name: "Colleague",
    invitationId: id,
    proof,
  });
  return await post("/sign-in/email", { email, password });
};

const customersWith = async (key: string) =>
  (
    await customerRouter.handle(
      new Request("http://localhost/customers?take=1", {
        headers: { "x-api-key": key },
      }),
    )
  ).status;

await mockStripe();

describe.concurrent("team", () => {
  test("lists the members, the pending invitations and the keys, of one organization", async () => {
    const owner = await createOwner();
    const [member, other] = await Promise.all([
      join(owner.organizationId, "member"),
      createOwner(),
    ]);
    const { email, id } = await invite(owner.cookie);
    await invite(other.cookie);

    expect((await organizationAs(owner.cookie).team.get()).data).toMatchObject({
      me: { id: owner.userId, role: "owner" },
      members: [
        { userId: owner.userId, role: "owner", twoFactorEnabled: true },
        { id: member.memberId, userId: member.userId, role: "member" },
      ],
      invitations: [{ id, email, role: "member" }],
      apiKeys: [],
    });
    expect((await organizationAs(member.cookie).team.get()).data).toMatchObject(
      {
        me: { id: member.userId, role: "member" },
        invitations: [],
      },
    );
  });

  test("an owner renames the organization, not its stores or another one", async () => {
    const [owner, other] = await Promise.all([createOwner(), createOwner()]);
    const member = await join(owner.organizationId, "member");
    await createShop(owner.cookie);
    const nameOf = async (organizationId: string) => {
      const [found] = await testDb.db
        .select({ name: organizationTable.name })
        .from(organizationTable)
        .where(eq(organizationTable.id, organizationId));
      return found?.name;
    };
    const storesOf = () =>
      testDb.db
        .select({ id: storeTable.id, name: storeTable.name })
        .from(storeTable)
        .where(eq(storeTable.organizationId, owner.organizationId))
        .orderBy(storeTable.id);
    const [stores, before, otherName] = await Promise.all([
      storesOf(),
      nameOf(owner.organizationId),
      nameOf(other.organizationId),
    ]);
    expect(stores).toHaveLength(1);

    const refused = await organizationAs(member.cookie).patch({ name: "Mine" });
    const anonymous = await organizationAs("").patch({ name: "Mine" });
    const invalid = await Promise.all(
      [
        "",
        "   ",
        "Two\nlines",
        "Two\u2028lines",
        "Two\u2029lines",
        "x".repeat(101),
      ].map((name) => organizationAs(owner.cookie).patch({ name })),
    );
    expect(refused.error).toMatchObject({
      status: 403,
      value: { code: "ORGANIZATION_OWNER_REQUIRED" },
    });
    expect(anonymous.status).toBe(401);
    expect(invalid.map(({ status }) => status)).toEqual(invalid.map(() => 422));
    expect(await nameOf(owner.organizationId)).toBe(String(before));

    const renamed = await organizationAs(owner.cookie).patch({
      name: " Spice World Group ",
    });

    expect(renamed.data).toEqual({ name: "Spice World Group" });
    expect(await nameOf(owner.organizationId)).toBe("Spice World Group");
    expect(await nameOf(other.organizationId)).toBe(String(otherName));
    expect(await storesOf()).toEqual(stores);
    const { data: listed } = await organizationAs(member.cookie).team.get();
    expect(listed?.me.role).toBe("member");
    const { email } = await invite(owner.cookie);
    expect(lastEmailTo(email)?.subject).toContain("Spice World Group");
  });

  test("a colleague without an account joins from the email, without a second one", async () => {
    const owner = await createOwner();
    const invitation = await invite(owner.cookie);
    const { email, id, link, proof } = invitation;
    expect(link.origin).toBe(new URL(env.DASHBOARD_URL).origin);
    expect(
      (await publicInvitations({ id }).get({ query: { proof } })).data,
    ).toMatchObject({
      id,
      email,
      role: "member",
      hasAccount: false,
    });

    const { cookie, status } = await signUp(invitation);
    expect(status).toBe(200);
    const accepted = await accept(cookie, id, proof);

    expect(accepted.status).toBe(200);
    expect(sentEmails.filter(({ to }) => to.includes(email))).toHaveLength(1);
    const { data } = await organizationAs(owner.cookie).team.get();
    expectDefined(data);
    const { invitations, members } = data;
    expect(invitations).toEqual([]);
    expect(members.at(-1)).toMatchObject({
      email,
      role: "member",
      twoFactorEnabled: false,
    });
    expect((await organizationAs(cookie).team.get()).error).toMatchObject({
      status: 403,
      value: { code: "TWO_FACTOR_SETUP_REQUIRED" },
    });
    expect(
      (await publicInvitations({ id }).get({ query: { proof } })).status,
    ).toBe(404);
  });

  test("a colleague who already has an account signs in and joins", async () => {
    const [owner, colleague] = await Promise.all([
      createOwner(),
      createSession(testDb, "customer", { twoFactor: true }),
    ]);
    const email = await emailOf(colleague.userId);
    const { id, proof } = await invite(owner.cookie, email, "owner");
    expect(
      (await publicInvitations({ id }).get({ query: { proof } })).data,
    ).toMatchObject({ hasAccount: true });

    const withoutLink = await Promise.all([
      accept(colleague.cookie, id),
      accept(colleague.cookie, id, "guess"),
    ]);
    const { status } = await accept(colleague.cookie, id, proof);

    for (const refused of withoutLink) {
      expect(refused).toMatchObject({
        status: 400,
        value: { code: "INVITATION_NOT_FOUND" },
      });
    }

    expect(status).toBe(200);
    expect(
      (await organizationAs(colleague.cookie).team.get()).data?.me,
    ).toEqual({
      id: colleague.userId,
      role: "owner",
    });
  });

  test("the id alone, which the inviter knows, opens nothing and verifies no address", async () => {
    const owner = await createOwner();
    const { email, id, proof } = await invite(owner.cookie);
    const other = newAddress();

    const [withoutProof, forged, elsewhere] = await Promise.all([
      publicInvitations({ id }).get({ query: { proof: "guess" } }),
      signUp({ email, id, proof: "guess" }),
      signUp({ email: other, id, proof }),
    ]);

    expect(withoutProof.error).toMatchObject({
      status: 404,
      value: { code: "INVITATION_NOT_FOUND" },
    });
    for (const refused of [forged, elsewhere]) {
      expect(refused).toMatchObject({
        status: 403,
        value: { code: "EMAIL_NOT_VERIFIED" },
      });
    }
    expect(lastEmailTo(other)?.subject).toBe(
      "Rechop - Confirm your email address",
    );
  });

  test("a password set by someone else on the invited address does not enter the team", async () => {
    const owner = await createOwner();
    const { email, id, proof } = await invite(owner.cookie);
    await post("/sign-up/email", { email, password, name: "Impostor" });
    const confirm = lastEmailTo(email)?.html.match(APPROVAL_LINK)?.groups?.link;
    expectDefined(confirm);
    const confirmed = await authHandler(
      new Request(confirm.replaceAll("&amp;", "&"), {
        headers: { "cf-connecting-ip": newCallerAddress() },
      }),
    );
    const mailbox = cookiesOf(confirmed);
    const impostor = await post("/sign-in/email", { email, password });
    expect(impostor.status).toBe(200);

    expect((await accept(mailbox, id, proof)).status).toBe(200);

    expect((await post("/sign-in/email", { email, password })).status).toBe(
      401,
    );
    const teamAs = async (cookie: string) =>
      (await organizationAs(cookie).team.get()).status;
    const withoutCache = (cookie: string) =>
      cookie
        .split("; ")
        .filter((one) => !one.includes("session_data"))
        .join("; ");
    expect(await teamAs(withoutCache(impostor.cookie))).toBe(401);
    expect(await teamAs(withoutCache(mailbox))).toBe(403);
  });

  test("an acceptance refused by a full team costs the account nothing", async () => {
    const owner = await createOwner();
    const { email, id, proof } = await invite(owner.cookie);
    await post("/sign-up/email", { email, password, name: "Colleague" });
    const confirm = lastEmailTo(email)?.html.match(APPROVAL_LINK)?.groups?.link;
    expectDefined(confirm);
    const mailbox = cookiesOf(
      await authHandler(
        new Request(confirm.replaceAll("&amp;", "&"), {
          headers: { "cf-connecting-ip": newCallerAddress() },
        }),
      ),
    );
    const others = Array.from({ length: 99 }, () => ({
      id: crypto.randomUUID(),
      name: "Member",
      email: newAddress(),
    }));
    await testDb.db.insert(userTable).values(others);
    await testDb.db.insert(memberTable).values(
      others.map((other) => ({
        id: crypto.randomUUID(),
        organizationId: owner.organizationId,
        userId: other.id,
        createdAt: new Date(),
      })),
    );

    expect((await accept(mailbox, id, proof)).status).toBe(403);

    expect((await post("/sign-in/email", { email, password })).status).toBe(
      200,
    );
  });

  test("a password sign-in under way when the account is emptied opens no session", async () => {
    const { userId } = await createSession(testDb, "customer");
    const email = await emailOf(userId);

    const { status } = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: userTable.id })
          .from(userTable)
          .where(eq(userTable.id, userId))
          .for("update"),
      () => post("/sign-in/email", { email, password: "password" }),
      async (tx) => {
        await tx.delete(accountTable).where(eq(accountTable.userId, userId));
        await tx.delete(sessionTable).where(eq(sessionTable.userId, userId));
      },
    );

    expect(status).toBe(401);
    expect(
      await testDb.db.$count(sessionTable, eq(sessionTable.userId, userId)),
    ).toBe(0);
  });

  test("someone who signs in with their password keeps it when they join", async () => {
    const owner = await createOwner();
    const email = newAddress();
    await post("/sign-up/email", { email, password, name: "Colleague" });
    await testDb.db
      .update(userTable)
      .set({ emailVerified: true })
      .where(eq(userTable.email, email));
    const { id, proof } = await invite(owner.cookie, email);
    const { cookie } = await post("/sign-in/email", { email, password });

    expect((await accept(cookie, id, proof)).status).toBe(200);

    expect((await post("/sign-in/email", { email, password })).status).toBe(
      200,
    );
  });

  test("an invitation works for its address only", async () => {
    const [owner, stranger] = await Promise.all([
      createOwner(),
      createSession(testDb, "customer"),
    ]);
    const { id, proof } = await invite(owner.cookie);

    expect(await accept(stranger.cookie, id, proof)).toMatchObject({
      status: 400,
    });
    expect(
      (await organizationAs(owner.cookie).team.get()).data?.members,
    ).toHaveLength(1);
  });

  test("sending again replaces the invitation, its role and its link", async () => {
    const owner = await createOwner();
    const first = await invite(owner.cookie);
    const second = await invite(owner.cookie, first.email, "owner");

    expect(
      (
        await publicInvitations({ id: first.id }).get({
          query: { proof: first.proof },
        })
      ).status,
    ).toBe(404);
    expect(
      (
        await publicInvitations({ id: second.id }).get({
          query: { proof: second.proof },
        })
      ).data,
    ).toMatchObject({
      role: "owner",
    });
    expect(
      (await organizationAs(owner.cookie).team.get()).data?.invitations,
    ).toMatchObject([{ id: second.id, role: "owner" }]);

    await testDb.db
      .update(invitationTable)
      .set({ expiresAt: new Date(0) })
      .where(eq(invitationTable.id, second.id));
    expect(
      (
        await publicInvitations({ id: second.id }).get({
          query: { proof: second.proof },
        })
      ).data?.expiresAt,
    ).toEqual(new Date(0));
    const third = await invite(owner.cookie, first.email);
    expect(
      (await organizationAs(owner.cookie).team.get()).data?.invitations,
    ).toMatchObject([{ id: third.id }]);
  });

  test("the same invitation sent several times at once leaves one", async () => {
    const owner = await createOwner();
    const email = newAddress();

    const answers = await Promise.all(
      Array.from({ length: 4 }, () =>
        post(
          "/organization/invite-member",
          { email, role: "member" },
          { cookie: owner.cookie },
        ),
      ),
    );

    const { data } = await organizationAs(owner.cookie).team.get();
    expectDefined(data);
    const { invitations } = data;
    expect(invitations).toHaveLength(1);
    expect(
      answers.flatMap(({ status, value }) => (status === 200 ? value?.id : [])),
    ).toContain(invitations[0]?.id);
  });

  test("a cancelled or expired invitation can no longer be accepted", async () => {
    const owner = await createOwner();
    const [cancelled, expired] = await Promise.all([
      invite(owner.cookie),
      invite(owner.cookie),
    ]);
    const [first, second] = await Promise.all([
      signUp(cancelled),
      signUp(expired),
    ]);
    await Promise.all([
      post(
        "/organization/cancel-invitation",
        { invitationId: cancelled.id },
        { cookie: owner.cookie },
      ),
      testDb.db
        .update(invitationTable)
        .set({ expiresAt: new Date(0) })
        .where(eq(invitationTable.id, expired.id)),
    ]);

    const answers = await Promise.all([
      accept(first.cookie, cancelled.id, cancelled.proof),
      accept(second.cookie, expired.id, expired.proof),
    ]);

    expect(answers.map(({ status }) => status)).toEqual([400, 400]);
    expect(
      (await organizationAs(owner.cookie).team.get()).data?.members,
    ).toHaveLength(1);
  });

  test("a dead link no longer verifies its address", async () => {
    const owner = await createOwner();
    const [cancelled, expired] = await Promise.all([
      invite(owner.cookie),
      invite(owner.cookie),
    ]);
    await Promise.all([
      post(
        "/organization/cancel-invitation",
        { invitationId: cancelled.id },
        { cookie: owner.cookie },
      ),
      testDb.db
        .update(invitationTable)
        .set({ expiresAt: new Date(0) })
        .where(eq(invitationTable.id, expired.id)),
    ]);

    for (const refused of await Promise.all([
      signUp(cancelled),
      signUp(expired),
    ])) {
      expect(refused).toMatchObject({
        status: 403,
        value: { code: "EMAIL_NOT_VERIFIED" },
      });
    }
  });

  test("says when the email did not leave, and keeps the invitation to send again", async () => {
    const owner = await createOwner();
    const email = `${randomLowerString()}@${UNREACHABLE_DOMAIN}`;

    const { status, value } = await post(
      "/organization/invite-member",
      { email, role: "member" },
      { cookie: owner.cookie },
    );

    expect({ status, code: value?.code }).toEqual({
      status: 424,
      code: "INVITATION_NOT_SENT",
    });
    expect(
      (await organizationAs(owner.cookie).team.get()).data?.invitations,
    ).toMatchObject([{ email }]);
  });

  test("a member neither invites, nor promotes, nor removes", async () => {
    const owner = await createOwner();
    const member = await join(owner.organizationId, "member");
    const ownerId = await memberIdOf(owner.cookie);
    const { id } = await invite(owner.cookie);
    const as = { cookie: member.cookie };

    const answers = await Promise.all([
      post(
        "/organization/invite-member",
        { email: newAddress(), role: "member" },
        as,
      ),
      post(
        "/organization/update-member-role",
        { memberId: member.memberId, role: "owner" },
        as,
      ),
      post(
        "/organization/update-member-role",
        { memberId: ownerId, role: "member" },
        as,
      ),
      post("/organization/remove-member", { memberIdOrEmail: ownerId }, as),
      post("/organization/cancel-invitation", { invitationId: id }, as),
    ]);

    expect(answers.every(({ status }) => status >= 400 && status < 500)).toBe(
      true,
    );
    expect((await organizationAs(owner.cookie).team.get()).data).toMatchObject({
      members: [{ role: "owner" }, { role: "member" }],
      invitations: [{ id }],
    });
  });

  test("refuses an unknown role and an owner without two-factor", async () => {
    const owner = await createOwner();
    const { memberId } = await join(owner.organizationId, "member");
    const as = { cookie: owner.cookie };
    const body = { email: newAddress(), role: "member" };

    const unknown = await Promise.all([
      post("/organization/invite-member", { ...body, role: "admin" }, as),
      post("/organization/invite-member", { ...body, role: ["owner"] }, as),
      post("/organization/update-member-role", { memberId, role: "admin" }, as),
      post("/organization/invite-member", { ...body, resend: true }, as),
    ]);
    await testDb.db
      .update(userTable)
      .set({ twoFactorEnabled: false })
      .where(eq(userTable.id, owner.userId));
    const locked = await Promise.all([
      post("/organization/invite-member", body, as),
      post("/organization/update-member-role", { memberId, role: "owner" }, as),
      post("/organization/remove-member", { memberIdOrEmail: memberId }, as),
    ]);

    expect(unknown.map(({ status }) => status)).toEqual([400, 400, 400, 400]);
    for (const refused of locked) {
      expect(refused).toMatchObject({
        status: 403,
        value: { code: "TWO_FACTOR_SETUP_REQUIRED" },
      });
    }
    expect(lastEmailTo(body.email)).toBeUndefined();
  });

  test("closes the organization routes no screen uses", async () => {
    const { cookie } = await createOwner();

    const statuses = await Promise.all(
      CLOSED_ORGANIZATION_PATHS.flatMap((path) =>
        ["GET", "POST"].map(async (method) => {
          const response = await authHandler(
            new Request(`${env.BETTER_AUTH_URL}/api/auth${path}`, {
              method,
              headers: {
                cookie,
                "content-type": "application/json",
                origin: env.DASHBOARD_URL,
                "cf-connecting-ip": newCallerAddress(),
              },
              ...(method === "POST" && { body: "{}" }),
            }),
          );
          return response.status;
        }),
      ),
    );

    expect(new Set(statuses)).toEqual(new Set([404]));
  });

  test("closes every admin route, even to a platform admin", async () => {
    const [admin, target] = await Promise.all([
      createSession(testDb, "member", { role: "admin" }),
      createOwner(),
    ]);
    const paths = Object.values(auth.api).flatMap(({ path }) =>
      path?.startsWith("/admin/") ? [path] : [],
    );
    expect(paths.length).toBeGreaterThanOrEqual(15);

    const statuses = await Promise.all(
      paths.flatMap((path) =>
        ["GET", "POST"].map(async (method) => {
          const response = await authHandler(
            new Request(`${env.BETTER_AUTH_URL}/api/auth${path}`, {
              method,
              headers: {
                cookie: admin.cookie,
                "content-type": "application/json",
                origin: env.DASHBOARD_URL,
                "cf-connecting-ip": newCallerAddress(),
              },
              ...(method === "POST" && {
                body: JSON.stringify({ userId: target.userId }),
              }),
            }),
          );
          return response.status;
        }),
      ),
    );

    expect(new Set(statuses)).toEqual(new Set([404]));
    expect(
      (await organizationAs(target.cookie).team.get()).data?.members,
    ).toHaveLength(1);
  });

  test("limits the invitations one address sends in a minute", async () => {
    const owner = await createOwner();
    const send = async (address: string) => {
      const { status } = await post(
        "/organization/invite-member",
        { email: newAddress(), role: "member" },
        {
          cookie: owner.cookie,
          "cf-connecting-ip": address,
          [PUBLIC_ORIGIN_HEADER]: new URL(env.DASHBOARD_URL).origin,
        },
      );
      return status;
    };

    const statuses = await Promise.all(
      Array.from({ length: 11 }, () => send("203.0.113.77")),
    );

    expect(statuses.toSorted()).toEqual([
      ...Array.from({ length: 10 }, () => 200),
      429,
    ]);
    expect(await send("203.0.113.78")).toBe(200);
  });
});

describe.concurrent("leaving a team", () => {
  test("takes the keys and the active organization, and coming back restores neither", async () => {
    const owner = await createOwner();
    const colleague = await join(owner.organizationId, "owner");
    const { data: key } = await organizationAs(colleague.cookie)[
      "api-keys"
    ].post(KEY);
    expectDefined(key);
    expect(await customersWith(key.key)).toBe(200);

    const removed = await post(
      "/organization/remove-member",
      { memberIdOrEmail: colleague.memberId },
      { cookie: owner.cookie },
    );

    expect(removed.status).toBe(200);
    expect(
      (await organizationAs(owner.cookie).team.get()).data?.apiKeys,
    ).toEqual([]);
    expect(
      await testDb.db.$count(
        sessionTable,
        and(
          eq(sessionTable.userId, colleague.userId),
          eq(sessionTable.activeOrganizationId, owner.organizationId),
        ),
      ),
    ).toBe(0);
    await auth.api.addMember({
      body: {
        userId: colleague.userId,
        organizationId: owner.organizationId,
        role: "member",
      },
    });
    expect(await customersWith(key.key)).toBe(401);
  });

  test("an owner demoted or gone leaves no invitation behind", async () => {
    const owner = await createOwner();
    const [demoted, leaver] = await Promise.all([
      join(owner.organizationId, "owner"),
      join(owner.organizationId, "owner"),
    ]);
    const kept = await invite(owner.cookie);
    await Promise.all([
      invite(demoted.cookie, newAddress(), "owner"),
      invite(leaver.cookie, newAddress(), "owner"),
    ]);
    expect(
      (await organizationAs(owner.cookie).team.get()).data?.invitations,
    ).toHaveLength(3);

    await Promise.all([
      post(
        "/organization/update-member-role",
        { memberId: demoted.memberId, role: "member" },
        { cookie: owner.cookie },
      ),
      post(
        "/organization/leave",
        { organizationId: owner.organizationId },
        { cookie: leaver.cookie },
      ),
    ]);

    expect(
      (await organizationAs(owner.cookie).team.get()).data?.invitations,
    ).toMatchObject([{ id: kept.id }]);
  });

  test("the database keeps the account of an only owner, as a replayed deletion would find it", async () => {
    const owner = await createOwner();
    const other = await join(owner.organizationId, "member");
    const remove = (userId: string) =>
      testDb.db
        .delete(userTable)
        .where(eq(userTable.id, userId))
        .returning({ id: userTable.id });

    await expect(remove(owner.userId)).rejects.toMatchObject({
      cause: { message: "An organization keeps at least one owner" },
    });
    expect(await remove(other.userId)).toHaveLength(1);
    expect(
      (await organizationAs(owner.cookie).team.get()).data?.members,
    ).toMatchObject([{ role: "owner" }]);
  });

  test("setting an owner to owner again keeps their invitations", async () => {
    const owner = await createOwner();
    const { id } = await invite(owner.cookie);

    const { status } = await post(
      "/organization/update-member-role",
      { memberId: await memberIdOf(owner.cookie), role: "owner" },
      { cookie: owner.cookie },
    );

    expect(status).toBe(200);
    expect(
      (await organizationAs(owner.cookie).team.get()).data?.invitations,
    ).toMatchObject([{ id }]);
  });

  test("the last owner neither leaves nor becomes a member", async () => {
    const { cookie, organizationId } = await createOwner();
    await join(organizationId, "member");
    const memberId = await memberIdOf(cookie);

    const answers = await Promise.all([
      post("/organization/leave", { organizationId }, { cookie }),
      post(
        "/organization/remove-member",
        { memberIdOrEmail: memberId },
        { cookie },
      ),
      post(
        "/organization/update-member-role",
        { memberId, role: "member" },
        { cookie },
      ),
    ]);

    expect(answers.map(({ status }) => status)).toEqual([400, 400, 400]);
    expect(await ownersOf(organizationId)).toBe(1);
  });

  test.each([
    ["leaves", "/organization/leave"],
    ["becomes a member", "/organization/update-member-role"],
  ])(
    "an owner who %s while the other owner is demoted stays",
    async (_, path) => {
      const first = await createOwner();
      const { organizationId } = first;
      const second = await join(organizationId, "owner");

      const { status } = await runBlocked(
        testDb,
        (tx) =>
          tx
            .update(memberTable)
            .set({ role: "member" })
            .where(eq(memberTable.id, second.memberId)),
        async () =>
          await post(
            path,
            path.endsWith("leave")
              ? { organizationId }
              : { memberId: await memberIdOf(first.cookie), role: "member" },
            { cookie: first.cookie },
          ),
        async () => undefined,
      );

      expect(status).toBeGreaterThanOrEqual(400);
      expect(await ownersOf(organizationId)).toBe(1);
    },
  );

  test("an owner removed while inviting leaves no invitation", async () => {
    const owner = await createOwner();
    const accomplice = await join(owner.organizationId, "owner");

    const { status } = await runBlocked(
      testDb,
      (tx) =>
        tx.delete(memberTable).where(eq(memberTable.id, accomplice.memberId)),
      () =>
        post(
          "/organization/invite-member",
          { email: newAddress(), role: "owner" },
          { cookie: accomplice.cookie },
        ),
      async () => undefined,
    );

    expect(status).toBeGreaterThanOrEqual(400);
    expect((await organizationAs(owner.cookie).team.get()).data).toMatchObject({
      members: [{ role: "owner" }],
      invitations: [],
    });
  });

  test("an owner removed while creating a key leaves no key", async () => {
    const owner = await createOwner();
    const leaver = await join(owner.organizationId, "owner");

    const { error } = await runBlocked(
      testDb,
      (tx) => tx.delete(memberTable).where(eq(memberTable.id, leaver.memberId)),
      () => organizationAs(leaver.cookie)["api-keys"].post(KEY),
      async () => undefined,
    );

    expect(error).toMatchObject({
      status: 403,
      value: { code: "API_KEY_ROLE_REQUIRED" },
    });
    expect(
      await testDb.db.$count(
        apikeyTable,
        eq(apikeyTable.referenceId, owner.organizationId),
      ),
    ).toBe(0);
  });
});

describe.concurrent("changing address", () => {
  test("still asks the new address to confirm", async () => {
    const { cookie, userId } = await createSession(testDb, "customer");
    const newEmail = newAddress();
    const email = await emailOf(userId);
    await post("/change-email", { newEmail, callbackURL: "/" }, { cookie });
    const approval =
      lastEmailTo(email)?.html.match(APPROVAL_LINK)?.groups?.link;
    expectDefined(approval);

    await authHandler(
      new Request(approval.replaceAll("&amp;", "&"), { headers: { cookie } }),
    );

    expect(lastEmailTo(newEmail)?.subject).toBe(
      "Rechop - Confirm your email address",
    );
  });
});
