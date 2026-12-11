import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { env } from "@spice-world/server/lib/env";
import { organizationRouter } from "@spice-world/server/modules/organizations";
import { productsRouter } from "@spice-world/server/modules/products";
import { accountRouter, userRouter } from "@spice-world/server/modules/users";
import { auth } from "@spice-world/server/plugins/auth.plugin";
import { and, eq } from "drizzle-orm";

import { memberTable, userTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createSession,
  createSessionCookie,
  createTestProducts,
  file,
  mockUtapi,
} from "../utils/helper";

await mockUtapi();

const photo = `${import.meta.dir}/../public/cumin.webp`;
const API_KEY = /^sw_/u;

const DAY_MS = 24 * 60 * 60 * 1000;

const keys = (cookie: string) =>
  treaty(organizationRouter, { headers: { cookie } }).organization["api-keys"];

const createKey = async (
  scopes: ("mcp:read" | "mcp:write")[] = ["mcp:write"],
  expiresInDays = 30,
) => {
  const { cookie, organizationId, userId } = await createSession(
    testDb,
    "member",
    {
      organization: "own",
    },
  );
  const { data, error } = await keys(cookie).post({
    name: "agent",
    scopes,
    expiresInDays,
  });
  if (error) {
    throw new Error(JSON.stringify(error.value));
  }
  return { cookie, organizationId: String(organizationId), userId, ...data };
};

const listKeys = async (cookie: string) => {
  const { data, error } = await keys(cookie).get();
  if (error) {
    throw new Error(JSON.stringify(error.value));
  }
  return data.keys;
};

const authRequest = (cookie: string, path: string, body: unknown) =>
  auth.handler(
    new Request(`${env.BETTER_AUTH_URL}/api/auth${path}`, {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        origin: env.BETTER_AUTH_URL,
      },
      body: JSON.stringify(body),
    }),
  );

const addImage = async (
  { key, organizationId }: { key: string; organizationId: string },
  sent: string | null = key,
) => {
  const [product] = await createTestProducts(
    testDb,
    1,
    "DRAFT",
    organizationId,
  );
  const form = new FormData();
  form.append("images", JSON.stringify({ create: [{ position: 0 }] }));
  form.append("images.create[0].file", file(photo));
  return await productsRouter.handle(
    new Request(`http://localhost/products/${product?.id}`, {
      method: "PATCH",
      headers: {
        "x-version": String(product?.version),
        ...(sent && { "x-api-key": sent }),
      },
      body: form,
    }),
  );
};

const listUsers = (key: string) =>
  userRouter.handle(
    new Request("http://localhost/users?take=1", {
      headers: { "x-api-key": key },
    }),
  );

describe.concurrent("API keys", () => {
  test("upload an image as multipart/form-data, as the MCP instructions describe", async () => {
    const created = await createKey();

    const [withKey, withoutKey, wrongKey] = await Promise.all([
      addImage(created),
      addImage(created, null),
      addImage(created, `${created.key}x`),
    ]);

    expect(withKey.status).toBe(200);
    expect(await withKey.json()).toMatchObject({
      images: [{ position: 0 }],
    });
    expect(withoutKey.status).toBe(401);
    expect(wrongKey.status).toBe(401);
  });

  test("refuses a key to a customer and to a member without two-factor", async () => {
    const [customer, member] = await Promise.all([
      createSessionCookie(testDb, "customer"),
      createSession(testDb, "member", { twoFactor: false }),
    ]);
    const body = {
      name: "agent",
      scopes: ["mcp:read" as const],
      expiresInDays: 30,
    };

    const [fromCustomer, fromMember] = await Promise.all([
      keys(customer).post(body),
      keys(member.cookie).post(body),
    ]);

    expect(fromCustomer.error).toMatchObject({
      status: 403,
      value: { code: "MEMBER_REQUIRED" },
    });
    expect(fromMember.error).toMatchObject({
      status: 403,
      value: { code: "TWO_FACTOR_SETUP_REQUIRED" },
    });
  });

  test("an admin manages the keys, a plain member only reads them", async () => {
    const [owner, admin, member] = await Promise.all([
      createKey(),
      createSession(testDb, "customer", { twoFactor: true }),
      createSession(testDb, "customer", { twoFactor: true }),
    ]);
    const { organizationId } = owner;
    await Promise.all(
      (
        [
          [admin, "admin"],
          [member, "member"],
        ] as const
      ).map(async ([colleague, role]) => {
        await auth.api.addMember({
          body: { userId: colleague.userId, organizationId, role },
        });
        await auth.api.setActiveOrganization({
          body: { organizationId },
          headers: new Headers({ cookie: colleague.cookie }),
        });
      }),
    );
    const body = {
      name: "agent",
      scopes: ["mcp:read" as const],
      expiresInDays: 30,
    };
    const asMember = keys(member.cookie);

    const [listed, created, rolled, deleted] = await Promise.all([
      asMember.get(),
      asMember.post(body),
      asMember({ id: owner.id }).roll.post(),
      asMember({ id: owner.id }).delete(),
    ]);
    const byAdmin = await keys(admin.cookie).post(body);

    expect(listed.data).toMatchObject({
      organization: { id: organizationId },
      canManage: false,
    });
    expect(listed.data?.keys.map(({ id }) => id)).toEqual([owner.id]);
    for (const { error } of [created, rolled, deleted]) {
      expect(error).toMatchObject({
        status: 403,
        value: { code: "API_KEY_ROLE_REQUIRED" },
      });
    }
    expect(byAdmin.data?.key).toMatch(API_KEY);
    expect((await listUsers(owner.key)).status).toBe(200);
  });

  test("belongs to the organization: listed there, with its creator, and not elsewhere", async () => {
    const [mine, theirs] = await Promise.all([createKey(), createKey()]);

    const [own, other] = await Promise.all([
      listKeys(mine.cookie),
      listKeys(theirs.cookie),
    ]);

    expect(own).toEqual([
      expect.objectContaining({
        id: mine.id,
        name: "agent",
        scopes: ["mcp:read", "mcp:write"],
        createdBy: { id: mine.userId, name: "member" },
      }),
    ]);
    expect(other.map(({ id }) => id)).toEqual([theirs.id]);
    expect((await keys(mine.cookie).get()).data).toMatchObject({
      organization: { id: mine.organizationId },
      canManage: true,
    });
  });

  test("a read-only key reads but cannot write", async () => {
    const created = await createKey(["mcp:read"]);
    const { key, scopes } = created;

    const [read, write] = await Promise.all([
      listUsers(key),
      addImage(created),
    ]);

    expect(scopes).toEqual(["mcp:read"]);
    expect(read.status).toBe(200);
    expect(write.status).toBe(403);
    expect(await write.json()).toMatchObject({ code: "INSUFFICIENT_SCOPE" });
  });

  test("mcp:write also grants mcp:read", async () => {
    const created = await createKey(["mcp:write"]);
    const { key, scopes } = created;

    const [read, write] = await Promise.all([
      listUsers(key),
      addImage(created),
    ]);

    expect(scopes).toEqual(["mcp:read", "mcp:write"]);
    expect(read.status).toBe(200);
    expect(write.status).toBe(200);
  });

  test("expires after the chosen number of days, at most 90", async () => {
    const before = Date.now();
    const { cookie, expiresAt } = await createKey(["mcp:read"], 7);
    const { error } = await keys(cookie).post({
      name: "agent",
      scopes: ["mcp:read"],
      expiresInDays: 91,
    });

    expect(expiresAt?.getTime()).toBeGreaterThanOrEqual(before + 7 * DAY_MS);
    expect(expiresAt?.getTime()).toBeLessThanOrEqual(Date.now() + 7 * DAY_MS);
    expect(error).toMatchObject({ status: 422 });
  });

  test("Better Auth's own key routes are closed", async () => {
    const { cookie, id, expiresAt } = await createKey(["mcp:read"]);

    const responses = await Promise.all([
      authRequest(cookie, "/api-key/create", { name: "agent" }),
      authRequest(cookie, "/api-key/update", { keyId: id, expiresIn: null }),
      authRequest(cookie, "/api-key/delete", { keyId: id }),
      auth.handler(
        new Request(`${env.BETTER_AUTH_URL}/api/auth/api-key/list`, {
          headers: { cookie },
        }),
      ),
    ]);

    expect(responses.map(({ status }) => status)).toEqual([404, 404, 404, 404]);
    expect(await listKeys(cookie)).toEqual([
      expect.objectContaining({ id, expiresAt, scopes: ["mcp:read"] }),
    ]);
  });

  test("stops a key once its creator loses two-factor or leaves the organization", async () => {
    const [lost, left] = await Promise.all([createKey(), createKey()]);
    await Promise.all([
      testDb.db
        .update(userTable)
        .set({ twoFactorEnabled: false })
        .where(eq(userTable.id, lost.userId)),
      testDb.db
        .delete(memberTable)
        .where(
          and(
            eq(memberTable.userId, left.userId),
            eq(memberTable.organizationId, left.organizationId),
          ),
        ),
    ]);

    const [withLost, withLeft] = await Promise.all([
      addImage(lost),
      addImage(left),
    ]);

    expect(withLost.status).toBe(401);
    expect(withLeft.status).toBe(401);
  });

  test("is accepted on member routes only, not on account or key routes", async () => {
    const { key } = await createKey();

    const [member, account, keyRoutes] = await Promise.all([
      listUsers(key),
      accountRouter.handle(
        new Request("http://localhost/account/apps", {
          headers: { "x-api-key": key },
        }),
      ),
      organizationRouter.handle(
        new Request("http://localhost/organization/api-keys", {
          headers: { "x-api-key": key },
        }),
      ),
    ]);

    expect(member.status).toBe(200);
    expect(account.status).toBe(401);
    expect(keyRoutes.status).toBe(401);
  });

  test("rolling a key replaces its value and keeps its id, name and expiry", async () => {
    const { cookie, key } = await createKey();
    const [before] = await listKeys(cookie);
    if (!before) {
      throw new Error("no key");
    }

    const { data } = await keys(cookie)({ id: before.id }).roll.post();
    if (!data) {
      throw new Error("roll failed");
    }
    const [after] = await listKeys(cookie);

    expect(data).toEqual({
      id: before.id,
      key: expect.stringMatching(API_KEY),
    });
    expect(data.key).not.toBe(key);
    expect(after).toEqual({ ...before, start: data.key.slice(0, 6) });
    const [oldKey, newKey] = await Promise.all([
      listUsers(key),
      listUsers(data.key),
    ]);
    expect(oldKey.status).toBe(401);
    expect(newKey.status).toBe(200);
  });

  test("a key of another organization can be neither rolled nor deleted", async () => {
    const [owner, other] = await Promise.all([createKey(), createKey()]);
    const { id } = owner;

    const [withKey, rolled, deleted] = await Promise.all([
      treaty(organizationRouter, { headers: { "x-api-key": owner.key } })
        .organization["api-keys"]({ id })
        .roll.post(),
      keys(other.cookie)({ id }).roll.post(),
      keys(other.cookie)({ id }).delete(),
    ]);

    expect(withKey.error).toMatchObject({ status: 401 });
    for (const { error } of [rolled, deleted]) {
      expect(error).toMatchObject({
        status: 404,
        value: { code: "API_KEY_NOT_FOUND" },
      });
    }
    expect((await listUsers(owner.key)).status).toBe(200);
  });

  test("deleting a key revokes it at once", async () => {
    const { cookie, id, key } = await createKey();

    const { data } = await keys(cookie)({ id }).delete();

    expect(data).toEqual({ id });
    expect(await listKeys(cookie)).toEqual([]);
    expect((await listUsers(key)).status).toBe(401);
  });
});
