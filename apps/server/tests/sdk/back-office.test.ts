import { afterAll, beforeAll, expect, mock, spyOn, test } from "bun:test";
import { randomBytes } from "node:crypto";

import { apiUrl } from "@rechop/server/lib/env";
import { auth } from "@rechop/server/plugins/auth.plugin";
import { eq } from "drizzle-orm";

import * as sdk from "../../../../packages/sdk/src/admin";
import { userTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createShop,
  createTestProducts,
  expectDefined,
  expectNoDrift,
} from "../utils/helper";
import { comeBack, connect, createOwner, join, served } from "../utils/sites";

const SITE = "http://localhost:3000";
const EXAMPLE = `${import.meta.dir}/../../../../packages/sdk/consumer/back-office.ts`;
const HOUR = 3_600_000;

let backOffice: (request: Request) => Promise<Response>;
let owner: Awaited<ReturnType<typeof createOwner>>;
let product: Awaited<ReturnType<typeof createTestProducts>>[number];

const browser = () => {
  const jar = new Map<string, string>();
  const visit = async (path: string, init: RequestInit = {}) => {
    const request = new Request(new URL(path, SITE), init);
    request.headers.set(
      "cookie",
      [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
    );
    const answer = await backOffice(request);
    for (const line of answer.headers.getSetCookie()) {
      expect(line).toContain("; HttpOnly; Secure; SameSite=Lax");
      const [pair = ""] = line.split(";");
      const [name = "", value = ""] = pair.split("=");
      if (value) {
        jar.set(name, value);
      } else {
        jar.delete(name);
      }
    }
    return answer;
  };
  const enter = async (cookie: string) => {
    const asked = await visit("/admin");
    expect(asked.status).toBe(303);
    const back = await comeBack(cookie, String(asked.headers.get("location")));
    return { back, entered: await visit(back) };
  };
  const send = (path: string, fields: Record<string, string>, origin = SITE) =>
    visit(path, {
      method: "POST",
      headers: { origin },
      body: new URLSearchParams(fields),
    });
  return { enter, jar, send, visit };
};

beforeAll(async () => {
  await auth.api.signJWT({ body: { payload: { sub: "jwks" } } });
  owner = await createOwner();
  await createShop(owner.cookie);
  const [made] = await createTestProducts(
    testDb,
    1,
    "PUBLISHED",
    owner.organizationId,
  );
  expectDefined(made);
  product = made;
  const site = await connect(owner.cookie);
  Object.assign(process.env, {
    RECHOP_API_URL: apiUrl,
    RECHOP_CLIENT_ID: site.clientId,
    RECHOP_CLIENT_SECRET: site.clientSecret,
    SESSION_KEY: randomBytes(32).toString("base64"),
    SITE_URL: SITE,
  });
  const { fetch: elsewhere } = globalThis;
  spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(
      (input: Parameters<typeof fetch>[0], init?: RequestInit) =>
        String(input).startsWith(apiUrl)
          ? served(input, init)
          : elsewhere(input, init),
      { preconnect: elsewhere.preconnect },
    ),
  );
  await mock.module("@rechop/sdk/admin", () => sdk);
  ({ backOffice } = await import(EXAMPLE));
});

afterAll(async () => {
  mock.restore();
  await expectNoDrift(testDb);
});

test.serial(
  "the example signs a member in, lists the catalog and drafts a dish",
  async () => {
    const { enter, jar, send, visit } = browser();
    const { back, entered } = await enter(owner.cookie);
    expect(entered.headers.get("location")).toBe("/admin");
    expect([...jar.keys()]).toEqual(["rechop_session"]);
    expect(jar.get("rechop_session")?.length).toBeLessThan(3000);
    expect((await visit(back)).status).toBe(400);

    const page = await visit("/admin");
    expect(page.headers.get("cache-control")).toBe("private, no-store");
    expect(await page.json()).toHaveLength(1);

    const fields = { id: product.id, version: String(product.version) };
    expect(
      (await send("/admin/draft", fields, "https://evil.test")).status,
    ).toBe(403);
    const drafted = await send("/admin/draft", fields);
    expect(await drafted.json()).toMatchObject({ status: "DRAFT" });
    expect((await send("/admin/draft", fields)).status).toBe(409);

    expect(
      (await send("/admin/sign-out", {}, "https://evil.test")).status,
    ).toBe(403);
    expect(jar.size).toBe(1);
    await send("/admin/sign-out", {});
    expect(jar.size).toBe(0);
  },
);

test.serial(
  "the example keeps the refreshed tokens even when its page fails, and ignores a cookie it did not seal",
  async () => {
    const { enter, jar, visit } = browser();
    await enter(owner.cookie);
    const first = jar.get("rechop_session");
    expectDefined(first);
    const later = spyOn(Date, "now").mockReturnValue(Date.now() + HOUR);
    const broken = await visit("/admin/draft", {
      method: "POST",
      headers: { origin: SITE, "content-type": "application/json" },
      body: "{}",
    });
    later.mockRestore();
    expect(broken.status).toBe(500);
    expect(jar.get("rechop_session")).not.toBe(first);
    expect((await visit("/admin")).status).toBe(200);

    jar.set("rechop_session", `${first.slice(0, -4)}AAAA`);
    expect((await visit("/admin")).status).toBe(303);
  },
);

test.serial(
  "the example tells a member to turn two-factor on, instead of sending them round",
  async () => {
    const member = await join(owner.organizationId, "member");
    const { enter, visit } = browser();
    await enter(member.cookie);
    await testDb.db
      .update(userTable)
      .set({ twoFactorEnabled: false })
      .where(eq(userTable.id, member.userId));
    expect((await visit("/admin")).status).toBe(403);
    const later = spyOn(Date, "now").mockReturnValue(Date.now() + HOUR);
    const refused = await visit("/admin");
    later.mockRestore();
    expect(refused.status).toBe(403);
    expect(await refused.text()).toContain("double authentification");
  },
);
