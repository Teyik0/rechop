import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { userRouter } from "@spice-world/server/modules/users";

import { sessionTable, userTable } from "../drizzle/schema";
import { testDb } from "./setup";
import {
  createSessionCookie,
  createTestOrder,
  expectDefined,
  randomLowerString,
} from "./utils/helper";

const api = treaty(userRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

const insertUsers = async (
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

describe.concurrent("users routes", () => {
  test("returns the same user from the list and getById, with its order totals", async () => {
    const tag = randomLowerString();
    const [user] = await insertUsers(tag, [{}]);
    expectDefined(user);
    const paid = await createTestOrder(testDb, user.id, "PAID");
    const fulfilled = await createTestOrder(testDb, user.id, "FULFILLED");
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
      totalSpent: paid.totalAmount + fulfilled.totalAmount,
      lastOrderAt: fulfilled.createdAt,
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
    });
    expect(admins.data?.map(({ id }) => id)).toEqual([admin.id]);
    expect(bans.data).toHaveLength(2);
    expect(bans.data).toContainEqual(
      expect.objectContaining({ id: banned.id, banReason: "fraud" }),
    );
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
      api.users.get({ query: { skip: 100_001 } }),
      api.users.get({
        query: { filter: "owner" as "admin" },
      }),
      api.users.facets.get({ query: { search: "a".repeat(101) } }),
    ]);
    expect(results.map(({ status }) => status)).toEqual([
      422, 422, 422, 422, 422, 422, 422,
    ]);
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
          ? { cookie: await createSessionCookie(testDb, "user") }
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
