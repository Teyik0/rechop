import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { SKIP_MAX } from "@rechop/server/modules/shared";
import { accountRouter, userRouter } from "@rechop/server/modules/users";
import type * as UserModel from "@rechop/server/modules/users/model";
import { eq } from "drizzle-orm";

import { cartTable, sessionTable, userTable } from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import {
  createSessionCookie,
  createTestOrder,
  expectDefined,
  randomLowerString,
} from "./utils/helper";

const sessionToken = /session_token=(?<token>[^.;]+)/u;
const hour = 3_600_000;

const api = treaty(userRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

const insertStrangers = async (
  tag: string,
  users: Partial<typeof userTable.$inferInsert>[],
) =>
  await testDb.db
    .insert(userTable)
    .values(
      users.map((user, index) => {
        const id = crypto.randomUUID();
        return {
          id,
          name: `${tag} ${index}`,
          email: `${id}@example.com`,
          ...user,
        };
      }),
    )
    .returning();

const insertUsers = async (
  tag: string,
  users: Partial<typeof userTable.$inferInsert>[],
) => {
  const inserted = await insertStrangers(tag, users);
  await testDb.db.insert(cartTable).values(
    inserted.map(({ id }) => ({
      storeId: spiceWorldStoreId,
      userId: id,
      organizationId: testDb.shopOrganizationId,
    })),
  );
  return inserted;
};

describe.concurrent("users routes", () => {
  test("returns the same user from the list and getById, with its order totals", async () => {
    const tag = randomLowerString();
    const [user] = await insertUsers(tag, [{}]);
    expectDefined(user);
    const paid = await createTestOrder(testDb, user.id, "PAID");
    const delivered = await createTestOrder(testDb, user.id, "PAID", {
      shipping: "DELIVERED",
    });
    await createTestOrder(testDb, user.id, "CANCELLED");
    await createTestOrder(testDb, user.id, "REFUNDED");
    const [session] = await testDb.db
      .insert(sessionTable)
      .values({
        id: crypto.randomUUID(),
        userId: user.id,
        token: crypto.randomUUID(),
        expiresAt: new Date(Date.now() + 60_000),
      })
      .returning();
    expectDefined(session);

    const [list, byId] = await Promise.all([
      api.users.get({ query: { search: tag } }),
      api.users({ id: user.id }).get(),
    ]);
    expectDefined(byId.data);
    const {
      stripeCustomerId,
      providers,
      lastLoginMethod,
      twoFactorEnabled,
      passkeys,
      updatedAt,
      ...item
    } = byId.data;
    expect(list.data).toEqual([item]);
    expect(byId.data).toMatchObject({
      id: user.id,
      banned: false,
      ordersCount: 2,
      totalSpent: [
        {
          currency: "EUR",
          amount: paid.totalAmount + delivered.totalAmount,
          orders: 2,
        },
      ],
      lastOrderAt: delivered.createdAt,
      lastActiveAt: session.updatedAt,
      providers: [],
      lastLoginMethod: null,
      twoFactorEnabled: false,
      passkeys: 0,
    });
  });

  test("filters by role and by active ban, and counts each filter", async () => {
    const tag = randomLowerString();
    const [customer, admin, banned] = await insertUsers(tag, [
      {},
      { role: "admin" },
      { banned: true, banReason: "fraud" },
      { banned: true, banExpires: new Date(Date.now() - 60_000) },
      { banned: true, banExpires: new Date(Date.now() + 60_000) },
    ]);
    expectDefined(customer);
    expectDefined(admin);
    expectDefined(banned);
    await createTestOrder(testDb, customer.id, "PAID");
    await createTestOrder(testDb, admin.id, "PENDING");

    const [facets, admins, bans] = await Promise.all([
      api.users.facets.get({ query: { search: tag } }),
      api.users.get({ query: { search: tag, filter: "admin" } }),
      api.users.get({ query: { search: tag, filter: "banned" } }),
    ]);
    expect(facets.data).toEqual({
      all: 5,
      user: 4,
      admin: 1,
      banned: 2,
      withOrders: 1,
      joinedLast30Days: 5,
      filter: { all: 5, user: 4, admin: 1, banned: 2 },
      orders: { with: 1, without: 4 },
      joined: 5,
    });
    expect(admins.data?.map(({ id }) => id)).toEqual([admin.id]);
    expect(bans.data).toHaveLength(2);
    expect(bans.data).toContainEqual(
      expect.objectContaining({ id: banned.id, banReason: "fraud" }),
    );
  });

  test("filters by paid orders and recent joins, counting each dimension without its own filter", async () => {
    const tag = randomLowerString();
    const old = new Date(Date.now() - 60 * 86_400_000);
    const [buyer, admin, idle, oldBuyer] = await insertUsers(tag, [
      {},
      { role: "admin" },
      { createdAt: old },
      { createdAt: old },
    ]);
    expectDefined(buyer);
    expectDefined(admin);
    expectDefined(idle);
    expectDefined(oldBuyer);
    await Promise.all([
      createTestOrder(testDb, buyer.id, "PAID"),
      createTestOrder(testDb, oldBuyer.id, "PAID"),
      createTestOrder(testDb, idle.id, "CANCELLED"),
    ]);

    const ids = (users: { id: string }[] | null) =>
      users?.map(({ id }) => id).sort();
    const [byOrders, byJoined, withCustomers, recent] = await Promise.all([
      api.users.get({ query: { search: tag, orders: "with" } }),
      api.users.get({
        query: { search: tag, orders: "without", joined: "30d" },
      }),
      api.users.facets.get({
        query: { search: tag, filter: "user", orders: "with" },
      }),
      api.users.facets.get({ query: { search: tag, joined: "30d" } }),
    ]);
    expect(ids(byOrders.data)).toEqual([buyer.id, oldBuyer.id].sort());
    expect(ids(byJoined.data)).toEqual([admin.id]);
    expect(withCustomers.data).toEqual({
      all: 4,
      user: 3,
      admin: 1,
      banned: 0,
      withOrders: 2,
      joinedLast30Days: 2,
      filter: { all: 2, user: 2, admin: 0, banned: 0 },
      orders: { with: 2, without: 1 },
      joined: 1,
    });
    expect(recent.data).toMatchObject({
      all: 4,
      filter: { all: 2, user: 1, admin: 1, banned: 0 },
      orders: { with: 1, without: 1 },
      joined: 2,
    });
  });

  test("sorts by totals and dates, keeping users without orders last", async () => {
    const tag = randomLowerString();
    const [big, small, none] = await insertUsers(tag, [{}, {}, {}]);
    expectDefined(big);
    expectDefined(small);
    expectDefined(none);
    await Promise.all([
      createTestOrder(testDb, big.id, "PAID", {
        totalAmount: 9000,
        createdAt: new Date(2026, 0, 1),
      }),
      createTestOrder(testDb, small.id, "PAID", {
        totalAmount: 1000,
        createdAt: new Date(2026, 0, 2),
      }),
      createTestOrder(testDb, small.id, "PAID", {
        currency: "USD",
        totalAmount: 50_000,
        createdAt: new Date(2025, 0, 1),
      }),
    ]);
    const sorted = async (query: Partial<UserModel.getQuery>) =>
      (await api.users.get({ query: { search: tag, ...query } })).data?.map(
        ({ id }) => id,
      );
    expect(
      await Promise.all([
        sorted({ sortBy: "totalSpent", sortDir: "desc", currency: "EUR" }),
        sorted({ sortBy: "totalSpent", sortDir: "asc", currency: "EUR" }),
        sorted({ sortBy: "totalSpent", sortDir: "desc", currency: "USD" }),
        sorted({ sortBy: "lastOrderAt", sortDir: "desc" }),
        sorted({ sortBy: "lastOrderAt", sortDir: "asc" }),
        sorted({ sortBy: "name", sortDir: "desc" }),
      ]),
    ).toEqual([
      [big.id, small.id, none.id],
      [none.id, small.id, big.id],
      [small.id, ...[big.id, none.id].toSorted().toReversed()],
      [small.id, big.id, none.id],
      [big.id, small.id, none.id],
      [none.id, small.id, big.id],
    ]);
    const { error } = await api.users.get({
      query: { search: tag, sortBy: "totalSpent" },
    });
    expect(error).toMatchObject({
      status: 422,
      value: { code: "SPENT_SORT_WITHOUT_CURRENCY" },
    });
  });

  test("pages newest first", async () => {
    const tag = randomLowerString();
    const users = await insertUsers(
      tag,
      [3, 1, 2].map((day) => ({ createdAt: new Date(2026, 0, day) })),
    );
    const [first, second] = await Promise.all([
      api.users.get({ query: { search: tag, skip: 0, take: 2 } }),
      api.users.get({ query: { search: tag, skip: 2, take: 2 } }),
    ]);
    expect(
      [...(first.data ?? []), ...(second.data ?? [])].map(({ id }) => id),
    ).toEqual(
      users
        .toSorted((a, b) => b.createdAt.getTime() - a.createdAt.getTime())
        .map(({ id }) => id),
    );
  });

  test("searches by email, with wildcards matched literally", async () => {
    const tag = randomLowerString();
    const [user] = await insertUsers(tag, [
      { name: "No Match", email: `${tag}_mail@example.com` },
    ]);
    expectDefined(user);
    const [byEmail, wildcard] = await Promise.all([
      api.users.get({ query: { search: `${tag}_mail` } }),
      api.users.get({ query: { search: `${tag}%` } }),
    ]);
    expect(byEmail.data?.map(({ id }) => id)).toEqual([user.id]);
    expect(wildcard.data).toEqual([]);
  });

  test("rejects invalid queries", async () => {
    const results = await Promise.all([
      api.users.get({ query: { search: "" } }),
      api.users.get({ query: { take: 0 } }),
      api.users.get({ query: { take: 101 } }),
      api.users.get({ query: { take: 1.5 } }),
      api.users.get({ query: { skip: SKIP_MAX + 1 } }),
      api.users.get({
        query: { filter: "owner" as "admin" },
      }),
      api.users.facets.get({ query: { search: "a".repeat(101) } }),
      api.users.get({ query: { orders: "some" as "with" } }),
      api.users.get({ query: { joined: "7d" as "30d" } }),
      api.users.get({ query: { sortBy: "email" as "name" } }),
      api.users.get({ query: { sortDir: "up" as "asc" } }),
    ]);
    expect(results.map(({ status }) => status)).toEqual(
      new Array(11).fill(422),
    );
  });

  test("hides users who never shopped at nor joined the merchant", async () => {
    const tag = randomLowerString();
    const [stranger] = await insertStrangers(tag, [{}]);
    expectDefined(stranger);
    const [list, facets, byId] = await Promise.all([
      api.users.get({ query: { search: tag } }),
      api.users.facets.get({ query: { search: tag } }),
      api.users({ id: stranger.id }).get(),
    ]);
    expect(list.data).toEqual([]);
    expect(facets.data?.all).toBe(0);
    expect(byId.error).toMatchObject({
      status: 404,
      value: { code: "USER_NOT_FOUND" },
    });
  });

  test("returns USER_NOT_FOUND for a missing user", async () => {
    const { error } = await api.users({ id: crypto.randomUUID() }).get();
    expect(error).toMatchObject({
      status: 404,
      value: { code: "USER_NOT_FOUND", detail: "User not found" },
    });
  });

  test.each([
    ["anonymous", 401],
    ["user", 403],
  ] as const)("refuses %s requests", async (role, expected) => {
    const client = treaty(userRouter, {
      headers:
        role === "user"
          ? { cookie: await createSessionCookie(testDb, "customer") }
          : {},
    });
    const results = await Promise.all([
      client.users.get({ query: {} }),
      client.users.facets.get({ query: {} }),
      client.users({ id: crypto.randomUUID() }).get(),
    ]);
    expect(results.map(({ status }) => status)).toEqual([
      expected,
      expected,
      expected,
    ]);
  });
});

describe.concurrent("account routes", () => {
  const insertSession = async (
    userId: string,
    expiresAt: Date,
    updatedAt: Date,
  ) => {
    const [session] = await testDb.db
      .insert(sessionTable)
      .values({
        id: crypto.randomUUID(),
        userId,
        token: crypto.randomUUID(),
        expiresAt,
        updatedAt,
      })
      .returning();
    expectDefined(session);
    return session;
  };

  const signIn = async (role: "customer" | "member" = "member") => {
    const cookie = await createSessionCookie(testDb, role);
    const token = cookie.match(sessionToken)?.groups?.token;
    expectDefined(token);
    const [current] = await testDb.db
      .select({ id: sessionTable.id, userId: sessionTable.userId })
      .from(sessionTable)
      .where(eq(sessionTable.token, token));
    expectDefined(current);
    return { cookie, current };
  };

  test("returns only the caller's active sessions, newest first", async () => {
    const { cookie, current } = await signIn();
    const [stranger] = await insertUsers(randomLowerString(), [{}]);
    expectDefined(stranger);
    const now = Date.now();
    const [older, newer, expired, strangerSession] = await Promise.all([
      insertSession(
        current.userId,
        new Date(now + hour),
        new Date(now - 2 * hour),
      ),
      insertSession(current.userId, new Date(now + hour), new Date(now - hour)),
      insertSession(current.userId, new Date(now - hour), new Date(now)),
      insertSession(stranger.id, new Date(now + hour), new Date(now)),
    ]);

    const { data, response, status } = await treaty(accountRouter, {
      headers: { cookie },
    }).account.sessions.get();

    expect(status).toBe(200);
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    expect(data?.map(({ id }) => id)).toEqual([current.id, newer.id, older.id]);
    expect(data?.[0]).not.toHaveProperty("token");
    expect(data?.map(({ id }) => id)).not.toContain(expired.id);
    expect(data?.map(({ id }) => id)).not.toContain(strangerSession.id);
  });

  test("still lists a session older than the 24h fresh age", async () => {
    const { cookie, current } = await signIn();
    await testDb.db
      .update(sessionTable)
      .set({ createdAt: new Date(Date.now() - 26 * hour) })
      .where(eq(sessionTable.id, current.id));

    const { data, status } = await treaty(accountRouter, {
      headers: { cookie },
    }).account.sessions.get();

    expect(status).toBe(200);
    expect(data?.map(({ id }) => id)).toContain(current.id);
  });

  test("revokes one of its own sessions", async () => {
    const { cookie, current } = await signIn();
    const other = await insertSession(
      current.userId,
      new Date(Date.now() + hour),
      new Date(),
    );
    const client = treaty(accountRouter, { headers: { cookie } });

    const revoked = await client.account.sessions({ id: other.id }).delete();
    const { data } = await client.account.sessions.get();

    expect(revoked.status).toBe(200);
    expect(revoked.response.headers.get("cache-control")).toBe(
      "private, no-store",
    );
    expect(data?.map(({ id }) => id)).not.toContain(other.id);
    expect(
      await testDb.db
        .select({ id: sessionTable.id })
        .from(sessionTable)
        .where(eq(sessionTable.id, other.id)),
    ).toEqual([]);
  });

  test("refuses to revoke another user's session", async () => {
    const { cookie } = await signIn();
    const [stranger] = await insertUsers(randomLowerString(), [{}]);
    expectDefined(stranger);
    const strangerSession = await insertSession(
      stranger.id,
      new Date(Date.now() + hour),
      new Date(),
    );

    const { error } = await treaty(accountRouter, {
      headers: { cookie },
    })
      .account.sessions({ id: strangerSession.id })
      .delete();

    expect(error).toMatchObject({
      status: 404,
      value: { code: "SESSION_NOT_FOUND", detail: "Session not found" },
    });
    expect(
      await testDb.db
        .select({ id: sessionTable.id })
        .from(sessionTable)
        .where(eq(sessionTable.id, strangerSession.id)),
    ).toHaveLength(1);
  });

  test("answers anonymous requests with 401", async () => {
    const client = treaty(accountRouter);
    const results = await Promise.all([
      client.account.sessions.get(),
      client.account.sessions({ id: crypto.randomUUID() }).delete(),
    ]);
    expect(results.map(({ status }) => status)).toEqual([401, 401]);
  });

  test("lets any signed-in role read its own sessions", async () => {
    const { cookie, current } = await signIn("customer");
    const { data, status } = await treaty(accountRouter, {
      headers: { cookie },
    }).account.sessions.get();
    expect(status).toBe(200);
    expect(data?.map(({ id }) => id)).toEqual([current.id]);
  });
});
