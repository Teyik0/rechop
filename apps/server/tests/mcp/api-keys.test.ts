import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { env } from "@spice-world/server/lib/env";
import { productsRouter } from "@spice-world/server/modules/products";
import { accountRouter, userRouter } from "@spice-world/server/modules/users";
import { auth } from "@spice-world/server/plugins/auth.plugin";
import { eq } from "drizzle-orm";

import { userTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createSessionCookie,
  createTestProducts,
  file,
  mockUtapi,
} from "../utils/helper";

await mockUtapi();

const photo = `${import.meta.dir}/../public/cumin.webp`;
const API_KEY = /^sw_/u;

const DAY_MS = 24 * 60 * 60 * 1000;

const createKey = async (
  scopes: ("mcp:read" | "mcp:write")[] = ["mcp:write"],
  expiresInDays = 30,
) => {
  const cookie = await createSessionCookie(testDb, "admin");
  const session = await auth.api.getSession({ headers: { cookie } });
  const { data, error } = await treaty(accountRouter, {
    headers: { cookie },
  }).account["api-keys"].post({ name: "agent", scopes, expiresInDays });
  if (error) {
    throw new Error(JSON.stringify(error.value));
  }
  return { cookie, userId: String(session?.user.id), ...data };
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

const addImage = async (key: string | null) => {
  const [product] = await createTestProducts(testDb, 1, "DRAFT");
  const form = new FormData();
  form.append("images", JSON.stringify({ create: [{ position: 0 }] }));
  form.append("images.create[0].file", file(photo));
  return await productsRouter.handle(
    new Request(`http://localhost/products/${product?.id}`, {
      method: "PATCH",
      headers: {
        "x-version": String(product?.version),
        ...(key && { "x-api-key": key }),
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
    const { key } = await createKey();

    const [withKey, withoutKey, wrongKey] = await Promise.all([
      addImage(key),
      addImage(null),
      addImage(`${key}x`),
    ]);

    expect(withKey.status).toBe(200);
    expect(await withKey.json()).toMatchObject({
      images: [{ position: 0 }],
    });
    expect(withoutKey.status).toBe(401);
    expect(wrongKey.status).toBe(401);
  });

  test("refuses a key to a user who is not an admin with two-factor", async () => {
    const cookie = await createSessionCookie(testDb, "user");
    const { error } = await treaty(accountRouter, {
      headers: { cookie },
    }).account["api-keys"].post({
      name: "agent",
      scopes: ["mcp:read"],
      expiresInDays: 30,
    });

    expect(error).toMatchObject({
      status: 403,
      value: { code: "MCP_ADMIN_REQUIRED" },
    });
  });

  test("a read-only key reads but cannot write", async () => {
    const { key, scopes } = await createKey(["mcp:read"]);

    const [read, write] = await Promise.all([listUsers(key), addImage(key)]);

    expect(scopes).toEqual(["mcp:read"]);
    expect(read.status).toBe(200);
    expect(write.status).toBe(403);
    expect(await write.json()).toMatchObject({ code: "INSUFFICIENT_SCOPE" });
  });

  test("mcp:write also grants mcp:read", async () => {
    const { key, scopes } = await createKey(["mcp:write"]);

    const [read, write] = await Promise.all([listUsers(key), addImage(key)]);

    expect(scopes).toEqual(["mcp:read", "mcp:write"]);
    expect(read.status).toBe(200);
    expect(write.status).toBe(200);
  });

  test("expires after the chosen number of days, at most 90", async () => {
    const before = Date.now();
    const { cookie, expiresAt } = await createKey(["mcp:read"], 7);
    const { error } = await treaty(accountRouter, {
      headers: { cookie },
    }).account["api-keys"].post({
      name: "agent",
      scopes: ["mcp:read"],
      expiresInDays: 91,
    });

    expect(expiresAt?.getTime()).toBeGreaterThanOrEqual(before + 7 * DAY_MS);
    expect(expiresAt?.getTime()).toBeLessThanOrEqual(Date.now() + 7 * DAY_MS);
    expect(error).toMatchObject({ status: 422 });
  });

  test("Better Auth cannot create a key, nor change its scopes or expiry", async () => {
    const { cookie, id, expiresAt } = await createKey(["mcp:read"]);

    const [create, update] = await Promise.all([
      authRequest(cookie, "/api-key/create", { name: "agent" }),
      authRequest(cookie, "/api-key/update", { keyId: id, expiresIn: null }),
    ]);
    const [after] = (await auth.api.listApiKeys({ headers: { cookie } }))
      .apiKeys;

    expect(create.status).toBe(404);
    expect(update.status).toBe(404);
    expect(after).toMatchObject({
      id,
      expiresAt,
      permissions: { mcp: ["read"] },
    });
  });

  test("stops a key once its owner is no longer an admin with two-factor", async () => {
    const { userId, key } = await createKey();
    await testDb.db
      .update(userTable)
      .set({ twoFactorEnabled: false })
      .where(eq(userTable.id, userId));

    expect((await addImage(key)).status).toBe(401);
  });

  test("is accepted on admin routes only, not on account routes", async () => {
    const { key } = await createKey();

    const [admin, account] = await Promise.all([
      listUsers(key),
      accountRouter.handle(
        new Request("http://localhost/account/apps", {
          headers: { "x-api-key": key },
        }),
      ),
    ]);

    expect(admin.status).toBe(200);
    expect(account.status).toBe(401);
  });

  test("rolling a key replaces its value and keeps its id, name and expiry", async () => {
    const { cookie, key } = await createKey();
    const [before] = (await auth.api.listApiKeys({ headers: { cookie } }))
      .apiKeys;
    if (!before) {
      throw new Error("no key");
    }
    const account = treaty(accountRouter, { headers: { cookie } });

    const { data } = await account.account["api-keys"]({
      id: before.id,
    }).roll.post();
    if (!data) {
      throw new Error("roll failed");
    }
    const [after] = (await auth.api.listApiKeys({ headers: { cookie } }))
      .apiKeys;

    expect(data).toEqual({
      id: before.id,
      key: expect.stringMatching(API_KEY),
    });
    expect(data.key).not.toBe(key);
    expect(after).toMatchObject({
      id: before.id,
      name: before.name,
      expiresAt: before.expiresAt,
      permissions: { mcp: ["read", "write"] },
      start: data.key.slice(0, 6),
    });
    const [oldKey, newKey] = await Promise.all([
      listUsers(key),
      listUsers(data.key),
    ]);
    expect(oldKey.status).toBe(401);
    expect(newKey.status).toBe(200);
  });

  test("refuses to roll a key with the key itself or from another account", async () => {
    const [owner, other] = await Promise.all([createKey(), createKey()]);
    const [ownerKey] = (
      await auth.api.listApiKeys({ headers: { cookie: owner.cookie } })
    ).apiKeys;
    const id = String(ownerKey?.id);

    const [withKey, fromOther] = await Promise.all([
      treaty(accountRouter, { headers: { "x-api-key": owner.key } })
        .account["api-keys"]({ id })
        .roll.post(),
      treaty(accountRouter, { headers: { cookie: other.cookie } })
        .account["api-keys"]({ id })
        .roll.post(),
    ]);

    expect(withKey.error).toMatchObject({ status: 401 });
    expect(fromOther.error).toMatchObject({
      status: 404,
      value: { code: "API_KEY_NOT_FOUND" },
    });
    expect((await listUsers(owner.key)).status).toBe(200);
  });
});
