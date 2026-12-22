import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { accountRouter } from "@rechop/server/modules/account";
import { eq } from "drizzle-orm";

import { sessionTable, userTable } from "../drizzle/schema";
import { testDb } from "./setup";
import {
  createSessionCookie,
  expectDefined,
  race,
  randomLowerString,
} from "./utils/helper";

const sessionToken = /session_token=(?<token>[^.;]+)/u;
const hour = 3_600_000;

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
    const [stranger] = await insertStrangers(randomLowerString(), [{}]);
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

  test.serial(
    "two revokes of one session: one revokes it, the other finds nothing",
    async () => {
      const { cookie, current } = await signIn();
      const other = await insertSession(
        current.userId,
        new Date(Date.now() + hour),
        new Date(),
      );
      const client = treaty(accountRouter, { headers: { cookie } });
      const revoke = () => client.account.sessions({ id: other.id }).delete();

      const replies = await race(
        testDb,
        sessionTable,
        other.id,
        revoke,
        revoke,
      );

      expect(replies.map(({ status }) => status).toSorted()).toEqual([
        200, 404,
      ]);
      expect(replies.map(({ error }) => error).filter(Boolean)).toMatchObject([
        { status: 404, value: { code: "SESSION_NOT_FOUND" } },
      ]);
      expect(
        await testDb.db
          .select({ id: sessionTable.id })
          .from(sessionTable)
          .where(eq(sessionTable.id, other.id)),
      ).toEqual([]);
    },
  );

  test("refuses to revoke another user's session", async () => {
    const { cookie } = await signIn();
    const [stranger] = await insertStrangers(randomLowerString(), [{}]);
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
