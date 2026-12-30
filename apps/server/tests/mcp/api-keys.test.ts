import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { env } from "@rechop/server/lib/env";
import { accountRouter } from "@rechop/server/modules/account";
import { customerRouter } from "@rechop/server/modules/customers";
import { locationRouter } from "@rechop/server/modules/locations";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { ORGANIZATION_HEADER } from "@rechop/server/modules/organizations/constants";
import { productsRouter } from "@rechop/server/modules/products";
import { auth } from "@rechop/server/plugins/auth.plugin";
import { eq } from "drizzle-orm";

import { apikeyTable, userTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createSession,
  createSessionCookie,
  createTestProducts,
  expectDefined,
  file,
  inTurn,
  LOCALE,
  mockUtapi,
  race,
  slugOf,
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
  const { data, error } = await treaty(organizationRouter, {
    headers: { cookie },
  }).organization.team.get();
  if (error) {
    throw new Error(JSON.stringify(error.value));
  }
  return data.apiKeys;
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

const listCustomers = (key: string) =>
  customerRouter.handle(
    new Request("http://localhost/customers?take=1", {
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

  test("an owner manages the keys, a member only reads them", async () => {
    const [owner, member] = await Promise.all([
      createKey(),
      createSession(testDb, "customer", { twoFactor: true }),
    ]);
    const { organizationId } = owner;
    await auth.api.addMember({
      body: { userId: member.userId, organizationId, role: "member" },
    });
    await auth.api.setActiveOrganization({
      body: { organizationId },
      headers: new Headers({ cookie: member.cookie }),
    });
    const asMember = keys(member.cookie);

    const [listed, created, rolled, deleted] = await Promise.all([
      listKeys(member.cookie),
      asMember.post({ name: "agent", scopes: ["mcp:read"], expiresInDays: 30 }),
      asMember({ id: owner.id }).roll.post(),
      asMember({ id: owner.id }).delete(),
    ]);

    expect(listed.map(({ id }) => id)).toEqual([owner.id]);
    for (const { error } of [created, rolled, deleted]) {
      expect(error).toMatchObject({
        status: 403,
        value: { code: "API_KEY_ROLE_REQUIRED" },
      });
    }
    expect((await listCustomers(owner.key)).status).toBe(200);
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
  });

  test("keeps its organization, whatever the header names", async () => {
    const [mine, theirs] = await Promise.all([createKey(), createKey()]);
    const [[own], [other]] = await Promise.all([
      createTestProducts(testDb, 1, "DRAFT", mine.organizationId),
      createTestProducts(testDb, 1, "DRAFT", theirs.organizationId),
    ]);
    expectDefined(own);
    expectDefined(other);
    const { products } = treaty(productsRouter, {
      headers: {
        "x-api-key": mine.key,
        [ORGANIZATION_HEADER]: await slugOf(testDb, theirs.organizationId),
      },
    });

    const query = { locale: LOCALE };
    const [ownRead, otherRead] = [
      await products({ id: own.id }).get({ query }),
      await products({ id: other.id }).get({ query }),
    ];
    expect(ownRead.data?.id).toBe(own.id);
    expect(otherRead.status).toBe(404);
  });

  test("a read-only key reads but cannot write", async () => {
    const created = await createKey(["mcp:read"]);
    const { key, scopes } = created;

    const [read, write] = await Promise.all([
      listCustomers(key),
      addImage(created),
    ]);

    expect(scopes).toEqual(["mcp:read"]);
    expect(read.status).toBe(200);
    expect(write.status).toBe(403);
    expect(await write.json()).toMatchObject({ code: "INSUFFICIENT_SCOPE" });
  });

  test("reads and changes every field of a location, the address told of its orders included", async () => {
    const { key } = await createKey();
    const { locations } = treaty(locationRouter, {
      headers: { "x-api-key": key },
    });
    const [place] = (await locations.get()).data ?? [];
    expectDefined(place);
    const alertEmail = "cuisine@example.com";
    const { data: saved, error } = await locations({
      locationId: place.id,
    }).patch(
      { name: "Cuisine", alertEmail },
      { headers: { "x-version": place.version } },
    );
    expect(error).toBeNull();
    expect(saved).toMatchObject({ name: "Cuisine", alertEmail });
    const { data: listed } = await locations.get();
    expect(listed).toEqual(saved ? [saved] : []);
  });

  test("mcp:write also grants mcp:read", async () => {
    const created = await createKey(["mcp:write"]);
    const { key, scopes } = created;

    const [read, write] = await Promise.all([
      listCustomers(key),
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

  test("stops a key once its creator loses two-factor", async () => {
    const created = await createKey();
    await testDb.db
      .update(userTable)
      .set({ twoFactorEnabled: false })
      .where(eq(userTable.id, created.userId));

    expect((await addImage(created)).status).toBe(401);
  });

  test("is accepted on member routes only, not on account or key routes", async () => {
    const { key } = await createKey();

    const [member, account, keyRoutes] = await Promise.all([
      listCustomers(key),
      accountRouter.handle(
        new Request("http://localhost/account/apps", {
          headers: { "x-api-key": key },
        }),
      ),
      organizationRouter.handle(
        new Request("http://localhost/organization/team", {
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
      listCustomers(key),
      listCustomers(data.key),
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
    expect((await listCustomers(owner.key)).status).toBe(200);
  });

  test("deleting a key revokes it at once", async () => {
    const { cookie, id, key } = await createKey();

    const { data } = await keys(cookie)({ id }).delete();

    expect(data).toEqual({ id });
    expect(await listKeys(cookie)).toEqual([]);
    expect((await listCustomers(key)).status).toBe(401);
  });

  test.serial(
    "two deletes of one key: one deletes it, the other finds nothing",
    async () => {
      const { cookie, id, key } = await createKey();

      const replies = await race(
        testDb,
        apikeyTable,
        id,
        () => keys(cookie)({ id }).delete(),
        () => keys(cookie)({ id }).delete(),
      );

      expect(replies.map(({ data }) => data).filter(Boolean)).toEqual([{ id }]);
      expect(replies.map(({ error }) => error).filter(Boolean)).toMatchObject([
        { status: 404, value: { code: "API_KEY_NOT_FOUND" } },
      ]);
      expect(await listKeys(cookie)).toEqual([]);
      expect((await listCustomers(key)).status).toBe(401);
    },
  );

  test.serial(
    "a roll then a delete of one key: both apply and no value of it works",
    async () => {
      const { cookie, id, key } = await createKey();

      const [rolled, deleted] = await inTurn(
        testDb,
        apikeyTable,
        id,
        () => keys(cookie)({ id }).roll.post(),
        () => keys(cookie)({ id }).delete(),
      );

      expect(rolled.data).toEqual({ id, key: expect.stringMatching(API_KEY) });
      expect(deleted.data).toEqual({ id });
      expect(await listKeys(cookie)).toEqual([]);
      const after = await Promise.all(
        [key, rolled.data?.key ?? ""].map(listCustomers),
      );
      expect(after.map(({ status }) => status)).toEqual([401, 401]);
    },
  );

  test.serial(
    "a delete then a roll of one key: the roll finds nothing to roll",
    async () => {
      const { cookie, id, key } = await createKey();

      const [deleted, rolled] = await inTurn(
        testDb,
        apikeyTable,
        id,
        () => keys(cookie)({ id }).delete(),
        () => keys(cookie)({ id }).roll.post(),
      );

      expect(deleted.data).toEqual({ id });
      expect(rolled.error).toMatchObject({
        status: 404,
        value: { code: "API_KEY_NOT_FOUND" },
      });
      expect(await listKeys(cookie)).toEqual([]);
      expect((await listCustomers(key)).status).toBe(401);
    },
  );
});
