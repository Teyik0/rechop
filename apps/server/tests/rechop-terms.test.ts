import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { RECHOP_TERMS_VERSION } from "@rechop/server/modules/organizations/constants";
import { auth } from "@rechop/server/plugins/auth.plugin";
import { eq } from "drizzle-orm";

import { termsAcceptanceTable } from "../drizzle/schema";
import { testDb } from "./setup";
import { createSession, expectDefined, mockStripe } from "./utils/helper";

const organizationAs = (headers: Record<string, string>) =>
  treaty(organizationRouter, { headers }).organization;

const acceptancesOf = (organizationId: string) =>
  testDb.db
    .select({
      userId: termsAcceptanceTable.userId,
      version: termsAcceptanceTable.version,
    })
    .from(termsAcceptanceTable)
    .where(eq(termsAcceptanceTable.organizationId, organizationId));

const merchantWithoutAcceptance = async () => {
  const { cookie, organizationId, userId } = await createSession(
    testDb,
    "member",
    { organization: "own" },
  );
  expectDefined(organizationId);
  return { cookie, organizationId, userId };
};

const memberOf = async (organizationId: string) => {
  const { cookie, userId } = await createSession(testDb, "customer", {
    twoFactor: true,
  });
  await auth.api.addMember({
    body: { userId, organizationId, role: "member" },
  });
  await auth.api.setActiveOrganization({
    body: { organizationId },
    headers: new Headers({ cookie }),
  });
  return { cookie, userId };
};

await mockStripe();

describe.concurrent("Rechop's terms", () => {
  test("an owner of a merchant opened before the terms accepts them once", async () => {
    const owner = await merchantWithoutAcceptance();
    const { terms } = organizationAs({ cookie: owner.cookie });

    expect((await terms.get()).data).toEqual({
      version: RECHOP_TERMS_VERSION,
      accepted: null,
      acceptedAt: null,
      owner: true,
    });

    const { data, error } = await terms.post({
      version: RECHOP_TERMS_VERSION,
    });
    expect(error).toBeNull();
    expect(data).toEqual({
      version: RECHOP_TERMS_VERSION,
      accepted: RECHOP_TERMS_VERSION,
      acceptedAt: expect.any(Date),
      owner: true,
    });
    expect((await terms.post({ version: RECHOP_TERMS_VERSION })).data).toEqual(
      data,
    );
    expect(await acceptancesOf(owner.organizationId)).toEqual([
      { userId: owner.userId, version: RECHOP_TERMS_VERSION },
    ]);
  });

  test("refuses another version than the one in force", async () => {
    const owner = await merchantWithoutAcceptance();

    const { error } = await organizationAs({ cookie: owner.cookie }).terms.post(
      { version: RECHOP_TERMS_VERSION + 1 },
    );

    expect(error).toMatchObject({
      status: 409,
      value: { code: "RECHOP_TERMS_CHANGED", version: RECHOP_TERMS_VERSION },
    });
    expect(await acceptancesOf(owner.organizationId)).toEqual([]);
  });

  test("a member who is not an owner reads them but does not accept them", async () => {
    const owner = await merchantWithoutAcceptance();
    const member = await memberOf(owner.organizationId);
    const { terms } = organizationAs({ cookie: member.cookie });

    expect((await terms.get()).data).toMatchObject({
      accepted: null,
      owner: false,
    });
    expect(
      (await terms.post({ version: RECHOP_TERMS_VERSION })).error,
    ).toMatchObject({
      status: 403,
      value: { code: "TERMS_OWNER_REQUIRED" },
    });
    expect(await acceptancesOf(owner.organizationId)).toEqual([]);
  });

  test("an API key of an owner accepts nothing", async () => {
    const owner = await merchantWithoutAcceptance();
    const { data: created } = await organizationAs({ cookie: owner.cookie })[
      "api-keys"
    ].post({ name: "agent", scopes: ["mcp:write"], expiresInDays: 7 });
    expectDefined(created);

    const { status } = await organizationAs({
      "x-api-key": created.key,
    }).terms.post({ version: RECHOP_TERMS_VERSION });

    expect(status).toBe(401);
    expect(await acceptancesOf(owner.organizationId)).toEqual([]);
  });
});
