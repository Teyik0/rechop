import { afterAll, describe, expect, spyOn, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { env } from "@rechop/server/lib/env";
import { customerRouter } from "@rechop/server/modules/customers";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { platformRouter } from "@rechop/server/modules/platform";
import { auth, authHandler } from "@rechop/server/plugins/auth.plugin";
import { and, eq } from "drizzle-orm";
import { log } from "evlog";

import {
  invitationTable,
  memberTable,
  organizationTable,
  userTable,
} from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import { lastEmailTo, sentEmails, unreachable } from "./utils/auth-services";
import {
  createSession,
  enableTwoFactor,
  expectDefined,
  mockStripe,
  race,
  randomLowerString,
  runBlocked,
  speakEnglish,
} from "./utils/helper";
import { signInShopper } from "./utils/shoppers";

const password = "a-long-unique-test-passphrase";
const INVITATION_LINK = /href="(?<link>[^"]*\/invitation\/[^"]*)"/u;
const REASON = "Asked by the owner, called back on the number we had";
const reason = { reason: REASON };
const NOTICE = "Rechop - Votre équipe a changé";
const WITH_READ = {
  name: "agent",
  scopes: ["mcp:read" as const],
  expiresInDays: 7,
};

await mockStripe();
const logged = spyOn(log, "info");
afterAll(() => logged.mockRestore());

const newAdmin = () =>
  createSession(testDb, "customer", { role: "admin", twoFactor: true });
const admin = await newAdmin();
const platformAs = (headers: Record<string, string>) =>
  treaty(platformRouter, { headers }).platform;
const platform = platformAs({ cookie: admin.cookie });

const newAddress = () => `${randomLowerString()}@example.com`;

const organizationAs = (cookie: string) =>
  treaty(organizationRouter, { headers: { cookie } }).organization;

const teamStatus = async (cookie: string) => {
  const { data, error } = await organizationAs(cookie).team.get();
  const { code } = (error?.value ?? {}) as { code?: string };
  return data ? data.me.role : (code ?? error?.status);
};

const keyStatus = async (key: string) =>
  (
    await customerRouter.handle(
      new Request("http://localhost/customers?take=1", {
        headers: { "x-api-key": key },
      }),
    )
  ).status;

let caller = 0;
const post = async (path: string, body: object, cookie = "") => {
  caller += 1;
  const response = await authHandler(
    new Request(`${env.BETTER_AUTH_URL}/api/auth${path}`, {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        origin: env.DASHBOARD_URL,
        "cf-connecting-ip": `198.22.${Math.floor(caller / 250)}.${(caller % 250) + 1}`,
      },
      body: JSON.stringify(body),
    }),
  );
  const { code } = ((await response.json()) ?? {}) as { code?: string };
  return {
    status: response.status,
    code,
    cookie: response.headers
      .getSetCookie()
      .map((one) => one.split(";")[0])
      .join("; "),
  };
};

const newOwner = async () => {
  const { cookie, email, organizationId, userId } = await createSession(
    testDb,
    "member",
    { organization: "own" },
  );
  return { cookie, email, organizationId: String(organizationId), userId };
};

const joinTeam = async (organizationId: string, role: "owner" | "member") => {
  const colleague = await createSession(testDb, "customer", {
    twoFactor: true,
  });
  await auth.api.addMember({
    body: { userId: colleague.userId, organizationId, role },
  });
  await auth.api.setActiveOrganization({
    body: { organizationId },
    headers: new Headers({ cookie: colleague.cookie }),
  });
  return colleague;
};

const linkTo = (email: string) => {
  const sent = lastEmailTo(email);
  const href = sent?.html.match(INVITATION_LINK)?.groups?.link;
  expectDefined(href);
  const link = new URL(href.replaceAll("&amp;", "&"));
  return {
    id: String(link.pathname.split("/").at(-1)),
    proof: String(link.searchParams.get("proof")),
    subject: sent?.subject,
  };
};

const invite = async (
  organizationId: string,
  email = newAddress(),
  role: "owner" | "member" = "member",
) => {
  const { data } = await platform
    .merchants({ id: organizationId })
    .invitations.post({ ...reason, email, role });
  expect(data).toEqual({
    id: expect.any(String),
    emailed: true,
    ownersEmailed: true,
  });
  return { email, ...linkTo(email.toLowerCase()) };
};

const accept = (
  cookie: string,
  { id, proof }: Record<"id" | "proof", string>,
) =>
  post("/organization/accept-invitation", { invitationId: id, proof }, cookie);

const signUp = async ({
  email,
  id,
  proof,
}: Awaited<ReturnType<typeof invite>>) => {
  await post("/sign-up/email", {
    email,
    password,
    name: "Colleague",
    invitationId: id,
    proof,
  });
  return (await post("/sign-in/email", { email, password })).cookie;
};

const noticesTo = (email: string) =>
  sentEmails.filter(
    ({ subject, to }) => subject === NOTICE && to.includes(email),
  );

const sheetOf = async (organizationId: string) => {
  const { data } = await platform.merchants({ id: organizationId }).get();
  expectDefined(data);
  return data;
};

const userSheet = async (id: string) => {
  const { data } = await platform.users({ id }).get();
  expectDefined(data);
  return data;
};

const loggedIn = (organizationId: string) =>
  logged.mock.calls.flatMap(([entry]) =>
    typeof entry === "object" && entry.organizationId === organizationId
      ? [entry]
      : [],
  );

const problemOf = ({
  error,
}: {
  error: { status: unknown; value: unknown } | null;
}) => ({
  status: error?.status,
  code: ((error?.value ?? {}) as { code?: string }).code,
});

const memberOf = (organizationId: string, userId: string, team = platform) =>
  team.merchants({ id: organizationId }).members({ userId });

const ownersOf = (organizationId: string) =>
  testDb.db.$count(
    memberTable,
    and(
      eq(memberTable.organizationId, organizationId),
      eq(memberTable.role, "owner"),
    ),
  );

describe.concurrent("invite", () => {
  test("opens nothing until a person without an account accepts", async () => {
    const owner = await newOwner();
    const sent = await invite(owner.organizationId);

    expect(sent.subject).toBe(
      `Rechop vous invite à rejoindre Shop ${owner.userId}`,
    );
    const { data: page } = await treaty(organizationRouter)
      .organization.invitations({ id: sent.id })
      .get({ query: { proof: sent.proof } });
    expect(page).toEqual({
      id: sent.id,
      email: sent.email,
      role: "member",
      organization: `Shop ${owner.userId}`,
      inviter: "Rechop",
      expiresAt: expect.any(Date),
      hasAccount: false,
    });
    const cookie = await signUp(sent);
    expect(await teamStatus(cookie)).toBe("MEMBER_REQUIRED");
    expect(await sheetOf(owner.organizationId)).toMatchObject({
      members: [{ userId: owner.userId }],
      invitations: [{ id: sent.id, email: sent.email, role: "member" }],
    });

    expect((await accept(cookie, sent)).status).toBe(200);

    expect(await teamStatus(cookie)).toBe("TWO_FACTOR_SETUP_REQUIRED");
    expect(await sheetOf(owner.organizationId)).toMatchObject({
      members: [{ userId: owner.userId }, { email: sent.email }],
      invitations: [],
    });
    const [notice, ...others] = noticesTo(owner.email);
    expect(others).toEqual([]);
    expect(notice?.html).toContain(sent.email);
    expect(notice?.html).not.toContain(REASON);
    expect(loggedIn(owner.organizationId)).toMatchObject([
      {
        action: "member_invited",
        invitationId: sent.id,
        role: "member",
        adminId: admin.userId,
        reason: REASON,
      },
    ]);
  });

  test("lets an account in once it accepts, and shows the invitation on its sheet", async () => {
    const [owner, colleague] = await Promise.all([newOwner(), newOwner()]);
    const { organizationId } = owner;
    const organization = { id: organizationId, name: `Shop ${owner.userId}` };
    expect((await userSheet(colleague.userId)).joinable).toContainEqual(
      organization,
    );

    const sent = await invite(
      organizationId,
      colleague.email.toUpperCase(),
      "owner",
    );

    const waiting = await userSheet(colleague.userId);
    expect(waiting.invitations).toMatchObject([
      { id: sent.id, organization, role: "owner" },
    ]);
    expect(waiting.joinable).not.toContainEqual(organization);
    expect(waiting.user.organizations).toHaveLength(1);

    expect((await accept(colleague.cookie, sent)).status).toBe(200);

    expect(
      (await organizationAs(colleague.cookie).team.get()).data,
    ).toMatchObject({
      me: { id: colleague.userId, role: "owner" },
      members: [{}, {}],
    });
    expect((await userSheet(colleague.userId)).invitations).toEqual([]);
  });

  test("sent again, replaces the link and the role, even of an owner's invitation", async () => {
    const owner = await newOwner();
    const { cookie, organizationId } = owner;
    const email = newAddress();
    await post(
      "/organization/invite-member",
      { email, role: "member", fromPlatform: true },
      cookie,
    );
    const first = linkTo(email);
    expect(first.subject).toContain("member vous invite");
    expect(
      await testDb.db
        .select({ fromPlatform: invitationTable.fromPlatform })
        .from(invitationTable)
        .where(eq(invitationTable.id, first.id)),
    ).toEqual([{ fromPlatform: false }]);

    const second = await invite(organizationId, email, "owner");

    expect((await sheetOf(organizationId)).invitations).toMatchObject([
      { id: second.id, email, role: "owner" },
    ]);
    const colleague = await signUp({ ...second, email });
    expect(await accept(colleague, first)).toMatchObject({
      status: 400,
      code: "INVITATION_NOT_FOUND",
    });
    expect((await accept(colleague, second)).status).toBe(200);
  });

  test("writes to a team in the main language of its catalog", async () => {
    const owner = await newOwner();
    await speakEnglish(owner.cookie);

    const sent = await invite(owner.organizationId);

    expect(sent.subject).toBe(
      `Rechop invites you to join Shop ${owner.userId}`,
    );
    expect(lastEmailTo(sent.email)?.html).toContain("As a member");
    expect(lastEmailTo(owner.email)).toMatchObject({
      subject: "Rechop - Your team changed",
      html: expect.stringContaining("The Rechop team invited"),
    });
  });

  test("keeps working on a connection that already sent many", async () => {
    const { organizationId } = await newOwner();
    const email = newAddress();
    const sendAgain = async (times: number): Promise<void> => {
      if (times > 0) {
        await invite(organizationId, email);
        await sendAgain(times - 1);
      }
    };
    await sendAgain(30);
    expect((await sheetOf(organizationId)).invitations).toMatchObject([
      { email },
    ]);
  });

  test("sent twice at once, leaves one", async () => {
    const { organizationId } = await newOwner();
    const email = newAddress();
    const answers = await Promise.all(
      Array.from({ length: 4 }, () =>
        platform
          .merchants({ id: organizationId })
          .invitations.post({ ...reason, email, role: "member" }),
      ),
    );
    expect(answers.map(({ status }) => status)).toEqual([200, 200, 200, 200]);
    const { invitations } = await sheetOf(organizationId);
    expect(invitations).toHaveLength(1);
    expect(answers.map(({ data }) => data?.id)).toContain(
      String(invitations[0]?.id),
    );
  });

  test("refuses a member, a Rechop admin, an unknown merchant and a bad body", async () => {
    const [owner, colleague] = await Promise.all([newOwner(), newAdmin()]);
    const { invitations } = platform.merchants({ id: owner.organizationId });
    const body = { ...reason, email: newAddress(), role: "member" as const };

    const refused = await Promise.all([
      invitations.post({ ...body, email: owner.email }),
      invitations.post({ ...body, email: admin.email }),
      invitations.post({ ...body, email: colleague.email.toUpperCase() }),
      platform.merchants({ id: "nobody" }).invitations.post(body),
    ]);
    const invalid = await Promise.all([
      invitations.post({ ...body, email: "nobody" }),
      invitations.post({ ...body, reason: "  " }),
      invitations.post({ ...body, role: "admin" as "owner" }),
    ]);

    expect(refused.map(problemOf)).toEqual([
      { status: 409, code: "ALREADY_MEMBER" },
      { status: 403, code: "PLATFORM_ADMIN_PROTECTED" },
      { status: 403, code: "PLATFORM_ADMIN_PROTECTED" },
      { status: 404, code: "MERCHANT_NOT_FOUND" },
    ]);
    expect(invalid.map(({ status }) => status)).toEqual([422, 422, 422]);
    expect((await sheetOf(owner.organizationId)).invitations).toEqual([]);
    expect(noticesTo(owner.email)).toEqual([]);
    expect((await userSheet(colleague.userId)).joinable).toEqual([]);
  });

  test("never lets a Rechop admin in, even one who takes the invited address later", async () => {
    const [owner, colleague] = await Promise.all([newOwner(), newAdmin()]);
    const sent = await invite(owner.organizationId);
    await testDb.db
      .update(userTable)
      .set({ email: sent.email })
      .where(eq(userTable.id, colleague.userId));

    expect(await accept(colleague.cookie, sent)).toMatchObject({
      status: 400,
      code: "INVITATION_NOT_FOUND",
    });

    const email = newAddress();
    await testDb.db
      .update(userTable)
      .set({ email })
      .where(eq(userTable.id, colleague.userId));
    await post(
      "/organization/invite-member",
      { email, role: "member" },
      owner.cookie,
    );
    expect((await accept(colleague.cookie, linkTo(email))).status).toBe(200);
  });

  test("says which email did not leave", async () => {
    const owner = await newOwner();
    const email = newAddress();
    unreachable.add(email);
    const send = async () =>
      (
        await platform
          .merchants({ id: owner.organizationId })
          .invitations.post({ ...reason, email, role: "member" })
      ).data;

    expect(await send()).toMatchObject({ emailed: false, ownersEmailed: true });
    unreachable.delete(email);
    unreachable.add(owner.email);
    expect(await send()).toMatchObject({ emailed: true, ownersEmailed: false });
    expect((await sheetOf(owner.organizationId)).invitations).toHaveLength(1);
  });

  test("an admin who leaves the Rechop team leaves no invitation behind", async () => {
    const [owner, leaver] = await Promise.all([newOwner(), newAdmin()]);
    const team = platformAs({ cookie: leaver.cookie });
    const { invitations } = team.merchants({ id: owner.organizationId });
    const body = { ...reason, role: "owner" as const };
    await invitations.post({ ...body, email: newAddress() });
    const kept = await invite(owner.organizationId);
    expect((await sheetOf(owner.organizationId)).invitations).toHaveLength(2);

    const refused = await runBlocked(
      testDb,
      (tx) =>
        tx
          .update(userTable)
          .set({ role: "user" })
          .where(eq(userTable.id, leaver.userId)),
      () => invitations.post({ ...body, email: newAddress() }),
      async () => undefined,
    );

    expect(problemOf(refused)).toEqual({
      status: 403,
      code: "PLATFORM_ADMIN_REQUIRED",
    });
    expect((await sheetOf(owner.organizationId)).invitations).toMatchObject([
      { id: kept.id },
    ]);
  });
});

describe.concurrent("cancel an invitation", () => {
  test("kills its link, whoever sent it", async () => {
    const owner = await newOwner();
    const { organizationId } = owner;
    const sent = await invite(organizationId);
    const cookie = await signUp(sent);
    const email = newAddress();
    await post(
      "/organization/invite-member",
      { email, role: "member" },
      owner.cookie,
    );
    const { invitations } = platform.merchants({ id: organizationId });

    for (const invitationId of [sent.id, linkTo(email).id]) {
      // biome-ignore lint/performance/noAwaitInLoops: one invitation after the other
      const { data } = await invitations({ invitationId }).delete();
      expect(data).toEqual({ id: invitationId });
    }

    expect((await accept(cookie, sent)).code).toBe("INVITATION_NOT_FOUND");
    expect(await teamStatus(cookie)).toBe("MEMBER_REQUIRED");
    expect((await sheetOf(organizationId)).invitations).toEqual([]);
    expect(loggedIn(organizationId).slice(1)).toMatchObject([
      { action: "invitation_cancelled", invitationId: sent.id },
      { action: "invitation_cancelled", adminId: admin.userId },
    ]);
  });

  test("answers 404 once accepted, or from another merchant", async () => {
    const [owner, other] = await Promise.all([newOwner(), newOwner()]);
    const [accepted, waiting] = await Promise.all([
      invite(owner.organizationId),
      invite(owner.organizationId),
    ]);
    await accept(await signUp(accepted), accepted);

    const refused = await Promise.all([
      platform
        .merchants({ id: owner.organizationId })
        .invitations({ invitationId: accepted.id })
        .delete(),
      platform
        .merchants({ id: other.organizationId })
        .invitations({ invitationId: waiting.id })
        .delete(),
    ]);

    expect(refused.map(problemOf)).toEqual(
      Array.from({ length: 2 }, () => ({
        status: 404,
        code: "INVITATION_NOT_FOUND",
      })),
    );
    expect(await sheetOf(owner.organizationId)).toMatchObject({
      members: [{}, {}],
      invitations: [{ id: waiting.id }],
    });
  });
});

describe.concurrent("an invitation around a member", () => {
  test("to a Rechop admin, sent by an owner, is not cancelled from here", async () => {
    const [owner, colleague] = await Promise.all([newOwner(), newAdmin()]);
    const { organizationId } = owner;
    await post(
      "/organization/invite-member",
      { email: colleague.email, role: "member" },
      owner.cookie,
    );
    const { id } = linkTo(colleague.email);

    const refused = await platform
      .merchants({ id: organizationId })
      .invitations({ invitationId: id })
      .delete();

    expect(problemOf(refused)).toEqual({
      status: 403,
      code: "PLATFORM_ADMIN_PROTECTED",
    });
    expect((await sheetOf(organizationId)).invitations).toMatchObject([
      { id, admin: true },
    ]);
  });

  test("still waiting when they are removed, no longer lets them back in", async () => {
    const [owner, other] = await Promise.all([newOwner(), newOwner()]);
    const { organizationId } = owner;
    const colleague = await joinTeam(organizationId, "member");
    const email = newAddress();
    const [sent, elsewhere, someoneElse] = [
      await invite(organizationId, email, "owner"),
      await invite(other.organizationId, email),
      await invite(organizationId),
    ];
    await testDb.db
      .update(userTable)
      .set({ email })
      .where(eq(userTable.id, colleague.userId));

    const { data } = await memberOf(organizationId, colleague.userId).delete(
      reason,
    );

    expect(data).toEqual({ ownersEmailed: true });
    expect((await accept(colleague.cookie, sent)).code).toBe(
      "INVITATION_NOT_FOUND",
    );
    expect((await sheetOf(organizationId)).invitations).toMatchObject([
      { id: someoneElse.id, admin: false },
    ]);
    expect((await accept(colleague.cookie, elsewhere)).status).toBe(200);
  });
});

describe.concurrent("change a role", () => {
  test("makes an owner, then a member again, at once, and tells the owners", async () => {
    const owner = await newOwner();
    const { organizationId } = owner;
    const colleague = await joinTeam(organizationId, "member");
    const member = memberOf(organizationId, colleague.userId);

    const promoted = await member.patch({ ...reason, role: "owner" });
    expect(promoted.data).toEqual({ ownersEmailed: true });
    expect(await teamStatus(colleague.cookie)).toBe("owner");
    expect(noticesTo(owner.email)).toHaveLength(1);
    expect(noticesTo(colleague.email)).toHaveLength(1);
    await post(
      "/organization/invite-member",
      { email: newAddress(), role: "owner" },
      colleague.cookie,
    );
    expect((await sheetOf(organizationId)).invitations).toHaveLength(1);

    const demoted = await member.patch({ ...reason, role: "member" });
    expect(demoted.data).toEqual({ ownersEmailed: true });
    expect(await teamStatus(colleague.cookie)).toBe("member");
    expect((await sheetOf(organizationId)).invitations).toEqual([]);
    expect(noticesTo(owner.email)).toHaveLength(2);
    expect(noticesTo(colleague.email)).toHaveLength(2);

    expect(
      problemOf(await member.patch({ ...reason, role: "member" })),
    ).toEqual({ status: 409, code: "ROLE_UNCHANGED" });
    expect(noticesTo(owner.email)).toHaveLength(2);
    expect(loggedIn(organizationId)).toMatchObject(
      ["owner", "member"].map((role) => ({
        action: "member_role_changed",
        role,
        userId: colleague.userId,
        adminId: admin.userId,
        reason: REASON,
      })),
    );
  });
});

describe.concurrent("remove", () => {
  test("closes one organization to its session and its API key, and keeps the other", async () => {
    const [owner, colleague] = await Promise.all([newOwner(), newOwner()]);
    const { organizationId } = owner;
    const keyOf = async () => {
      const { data } = await organizationAs(colleague.cookie)["api-keys"].post(
        WITH_READ,
      );
      expectDefined(data);
      return data.key;
    };
    const kept = await keyOf();
    await auth.api.addMember({
      body: { userId: colleague.userId, organizationId, role: "owner" },
    });
    await auth.api.setActiveOrganization({
      body: { organizationId },
      headers: new Headers({ cookie: colleague.cookie }),
    });
    const lost = await keyOf();
    expect(await Promise.all([lost, kept].map(keyStatus))).toEqual([200, 200]);
    expect(await teamStatus(colleague.cookie)).toBe("owner");

    const { data } = await memberOf(organizationId, colleague.userId).delete(
      reason,
    );

    expect(data).toEqual({ ownersEmailed: true });
    expect(await teamStatus(colleague.cookie)).toBe(
      "ACTIVE_ORGANIZATION_REQUIRED",
    );
    expect(await Promise.all([lost, kept].map(keyStatus))).toEqual([401, 200]);
    expect((await userSheet(colleague.userId)).user.organizations).toEqual([
      {
        id: colleague.organizationId,
        name: `Shop ${colleague.userId}`,
        role: "owner",
      },
    ]);
    expect(noticesTo(owner.email)).toHaveLength(1);
    expect(noticesTo(colleague.email)).toHaveLength(1);
    expect(loggedIn(organizationId)).toMatchObject([
      { action: "member_removed", userId: colleague.userId, reason: REASON },
    ]);
  });

  test("replaces an owner who left: invite the next one, then remove them", async () => {
    const gone = await newOwner();
    const { organizationId } = gone;
    const sheet = await userSheet(gone.userId);
    expect(sheet.lastOwnerOf).toEqual([organizationId]);
    const next = await invite(organizationId, newAddress(), "owner");
    const remove = () => memberOf(organizationId, gone.userId).delete(reason);
    expect(problemOf(await remove())).toEqual({
      status: 409,
      code: "LAST_OWNER",
    });

    const cookie = await signUp(next);
    await accept(cookie, next);
    expect((await userSheet(gone.userId)).lastOwnerOf).toEqual([]);
    expect((await remove()).error).toBeNull();

    const { members } = await sheetOf(organizationId);
    expect(members).toMatchObject([{ email: next.email, role: "owner" }]);
    await enableTwoFactor(testDb, String(members[0]?.userId));
    expect(await teamStatus(cookie)).toBe("owner");
    expect(await teamStatus(gone.cookie)).toBe("MEMBER_REQUIRED");
  });
});

describe.concurrent("the last owner", () => {
  test("is neither removed nor demoted, and nobody is told", async () => {
    const owner = await newOwner();
    await joinTeam(owner.organizationId, "member");
    const member = memberOf(owner.organizationId, owner.userId);
    const refused = await Promise.all([
      member.delete(reason),
      member.patch({ ...reason, role: "member" }),
    ]);
    expect(refused.map(problemOf)).toEqual(
      Array.from({ length: 2 }, () => ({ status: 409, code: "LAST_OWNER" })),
    );
    expect(await teamStatus(owner.cookie)).toBe("owner");
    expect(noticesTo(owner.email)).toEqual([]);
    expect(loggedIn(owner.organizationId)).toEqual([]);
  });

  test("stays when both owners are removed or demoted at once", async () => {
    const first = await newOwner();
    const { organizationId } = first;
    const second = await joinTeam(organizationId, "owner");

    const answers = await race(
      testDb,
      organizationTable,
      organizationId,
      () => memberOf(organizationId, first.userId).delete(reason),
      () =>
        memberOf(organizationId, second.userId).patch({
          ...reason,
          role: "member",
        }),
    );

    expect(answers.map(({ status }) => status).toSorted()).toEqual([200, 409]);
    expect(await ownersOf(organizationId)).toBe(1);
  });

  test("stays when the other owner leaves meanwhile", async () => {
    const owner = await newOwner();
    const { organizationId } = owner;
    const leaver = await joinTeam(organizationId, "owner");
    const answer = await runBlocked(
      testDb,
      (tx) =>
        tx.delete(memberTable).where(eq(memberTable.userId, leaver.userId)),
      () => memberOf(organizationId, owner.userId).delete(reason),
      async () => undefined,
    );
    expect(problemOf(answer)).toEqual({ status: 409, code: "LAST_OWNER" });
    expect(await ownersOf(organizationId)).toBe(1);
  });
});

const actionsOn = (
  organizationId: string,
  userId: string,
  invitationId: string,
  team = platform,
): (() => PromiseLike<{
  error: { status: unknown; value: unknown } | null;
  status: number;
}>)[] => {
  const merchant = team.merchants({ id: organizationId });
  return [
    () => merchant.members({ userId }).patch({ ...reason, role: "owner" }),
    () => merchant.members({ userId }).delete(reason),
    () =>
      merchant.invitations.post({
        ...reason,
        email: newAddress(),
        role: "owner",
      }),
    () => merchant.invitations({ invitationId }).delete(),
  ];
};

describe.concurrent("who may act, and on whom", () => {
  test("refuses to change a Rechop admin, oneself included", async () => {
    const [{ organizationId }, colleague] = await Promise.all([
      newOwner(),
      newAdmin(),
    ]);
    for (const { userId } of [admin, colleague]) {
      // biome-ignore lint/performance/noAwaitInLoops: one admin after the other
      await auth.api.addMember({
        body: { userId, organizationId, role: "member" },
      });
      const answers = await Promise.all(
        actionsOn(organizationId, userId, "none")
          .slice(0, 2)
          .map((act) => act()),
      );
      expect(answers.map(problemOf)).toEqual(
        Array.from({ length: 2 }, () => ({
          status: 403,
          code: "PLATFORM_ADMIN_PROTECTED",
        })),
      );
    }
    const { members } = await sheetOf(organizationId);
    expect(members.map((member) => member.admin)).toEqual([false, true, true]);
  });

  test("answers 404 for a merchant's customer, and for someone of another team", async () => {
    const [{ organizationId }, stranger, buyer] = await Promise.all([
      newOwner(),
      newOwner(),
      signInShopper({ storeId: spiceWorldStoreId }),
    ]);
    const codes = await Promise.all(
      [buyer.customerId, "nobody", stranger.userId].flatMap((userId) =>
        actionsOn(organizationId, userId, "none")
          .slice(0, 2)
          .map(async (act) => problemOf(await act())),
      ),
    );
    expect(codes).toEqual(
      [
        "USER_NOT_FOUND",
        "USER_NOT_FOUND",
        "USER_NOT_FOUND",
        "USER_NOT_FOUND",
        "MEMBER_NOT_FOUND",
        "MEMBER_NOT_FOUND",
      ].map((code) => ({ status: 404, code })),
    );
    expect(await teamStatus(stranger.cookie)).toBe("owner");
  });

  test("opens to a Rechop admin with two-factor only", async () => {
    const [owner, halfAdmin] = await Promise.all([
      newOwner(),
      createSession(testDb, "customer", { role: "admin" }),
    ]);
    const { organizationId } = owner;
    const colleague = await joinTeam(organizationId, "member");
    const { id } = await invite(organizationId);
    const { data: key } = await organizationAs(owner.cookie)["api-keys"].post(
      WITH_READ,
    );
    expectDefined(key);
    const refusals = await Promise.all(
      [
        ["cookie", ""],
        ["x-api-key", key.key],
        ["cookie", owner.cookie],
        ["cookie", halfAdmin.cookie],
      ].map(async ([name = "", value = ""]) =>
        (
          await Promise.all(
            actionsOn(
              organizationId,
              colleague.userId,
              id,
              platformAs({ [name]: value }),
            ).map((act) => act()),
          )
        ).map(({ status }) => status),
      ),
    );
    expect(refusals).toEqual(
      [401, 401, 403, 403].map((status) => [status, status, status, status]),
    );
    expect(await sheetOf(organizationId)).toMatchObject({
      members: [{ role: "owner" }, { role: "member" }],
      invitations: [{ id }],
    });
  });
});
