import { describe, expect, test } from "bun:test";

import { env } from "@rechop/server/lib/env";
import { RECHOP_TERMS_VERSION } from "@rechop/server/modules/organizations/constants";
import { eq } from "drizzle-orm";

import { invitationTable, organizationTable } from "../drizzle/schema";
import { testDb } from "./setup";
import { createSession, mockStripe, randomLowerString } from "./utils/helper";

await mockStripe();
const { api } = await import("@rechop/server/api");

const dashboard = new URL(env.DASHBOARD_URL);
const NEIGHBOUR = `${dashboard.protocol}//neighbour.${dashboard.host}`;
const ELSEWHERE = [NEIGHBOUR, "https://epices.example.com", "null"];

const send = async (
  path: string,
  { cookie, origin }: { cookie: string; origin?: string },
  fields?: Record<string, string>,
) => {
  const body = new FormData();
  for (const [name, value] of Object.entries(fields ?? {})) {
    body.set(name, value);
  }
  const { status } = await api.handle(
    new Request(`http://localhost${path}`, {
      headers: { cookie, ...(origin && { origin }) },
      ...(fields && { method: "POST", body }),
    }),
  );
  return status;
};

describe.concurrent("a form sent with the session of the dashboard", () => {
  test("opens a merchant from the dashboard, never from another website", async () => {
    const { cookie } = await createSession(testDb, "customer");
    const name = `curry ${randomLowerString(12)}`;
    const open = (origin: string) =>
      send(
        "/organization",
        { cookie, origin },
        {
          name,
          handle: randomLowerString(12),
          currency: "EUR",
          locale: "fr",
          terms: String(RECHOP_TERMS_VERSION),
        },
      );
    const opened = () =>
      testDb.db.$count(organizationTable, eq(organizationTable.name, name));

    expect(await Promise.all(ELSEWHERE.map(open))).toEqual([401, 401, 401]);
    expect(await opened()).toBe(0);
    expect(await open(dashboard.origin)).toBe(201);
    expect(await opened()).toBe(1);
  });

  test("creates an API key from the dashboard or a script, never from another website", async () => {
    const { cookie } = await createSession(testDb);
    const create = (origin?: string) =>
      send(
        "/organization/api-keys",
        { cookie, origin },
        { name: "agent", scopes: '["mcp:read"]', expiresInDays: "30" },
      );
    expect(await Promise.all(ELSEWHERE.map(create))).toEqual([401, 401, 401]);
    expect(await create(dashboard.origin)).toBe(200);
    expect(await create()).toBe(200);
  });

  test("invites to a merchant's team from /platform, never from another website", async () => {
    const { cookie } = await createSession(testDb, "customer", {
      role: "admin",
      twoFactor: true,
    });
    const email = `${randomLowerString(12)}@example.com`;
    const invite = (origin: string) =>
      send(
        `/platform/merchants/${testDb.shopOrganizationId}/invitations`,
        { cookie, origin },
        { email, reason: "asked by the owner", role: "owner" },
      );
    const invited = () =>
      testDb.db.$count(invitationTable, eq(invitationTable.email, email));

    expect(await Promise.all(ELSEWHERE.map(invite))).toEqual([401, 401, 401]);
    expect(await invited()).toBe(0);
    expect(await invite(dashboard.origin)).toBe(200);
    expect(await invited()).toBe(1);
  });

  test("still reads, which CORS hides from the page that asks", async () => {
    const { cookie } = await createSession(testDb);
    expect(
      await send("/organization/team", { cookie, origin: NEIGHBOUR }),
    ).toBe(200);
  });
});
