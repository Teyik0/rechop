import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  spyOn,
  test,
} from "bun:test";

import { treaty } from "@elysia/eden";
import { env } from "@rechop/server/lib/env";
import { aiRouter } from "@rechop/server/modules/mcp";
import { MAX_CHAT_BYTES } from "@rechop/server/modules/mcp/constants";
import { eq, sql } from "drizzle-orm";
import { Elysia } from "elysia";

import { rateLimitTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import { createMember, expectDefined } from "../utils/helper";
import { setPlan } from "../utils/stores";

const DAY_MS = 86_400_000;
const PLATFORM = "chat:platform:";

const app = aiRouter(new Elysia());
const run = {
  threadId: "thread",
  runId: "run",
  state: {},
  messages: [{ id: "1", role: "user", content: "Hello" }],
  tools: [],
  context: [],
  forwardedProps: {},
};

const answer = `data: ${JSON.stringify({
  id: "answer",
  object: "chat.completion.chunk",
  created: 0,
  model: "model",
  choices: [{ index: 0, delta: { content: "Hi" }, finish_reason: "stop" }],
})}\n\ndata: [DONE]\n\n`;

const say = async (cookie: string, body: Partial<typeof run> | object = {}) => {
  const { data, error, status } = await treaty(app, {
    headers: { cookie },
  }).chat.post({ ...run, ...body });
  if (data) {
    await Array.fromAsync(data as unknown as AsyncIterable<unknown>);
  }
  return { error, status };
};

const usedOf = async (key: string) => {
  const [window] = await testDb.db
    .select({ count: rateLimitTable.count })
    .from(rateLimitTable)
    .where(eq(rateLimitTable.key, key));
  return window?.count ?? 0;
};

const fill = (key: string, count: number) =>
  testDb.db
    .insert(rateLimitTable)
    .values({ key, count, resetAt: sql`now() + interval '24 hours'` });

const limitReached = (
  detail: string,
  plan: "FREE" | "PRO" | "MAX",
  reached = "MESSAGES",
) => ({
  status: 429,
  error: { value: { code: "CHAT_LIMIT_REACHED", detail, plan, reached } },
});
const TEAM_LIMITS = {
  FREE: "Your team has sent its 20 assistant messages for today. Pro gives 100 a day and Max 300: an owner changes the plan on Settings > Organization.",
  PRO: "Your team has sent its 100 assistant messages for today. Max gives 300 a day: an owner changes the plan on Settings > Organization.",
  MAX: "Your team has sent its 300 assistant messages for today.",
};
const PLATFORM_LIMIT =
  "The assistant has reached its daily limit for all merchants.";

describe("chat limits", () => {
  const { AI_API_KEY } = env;
  const { fetch } = globalThis;
  const network = spyOn(globalThis, "fetch");
  const toModel = ([input]: Parameters<typeof fetch>) =>
    String(input instanceof Request ? input.url : input).startsWith(
      "https://opencode.ai/",
    );
  const modelCalls = () => network.mock.calls.filter(toModel);

  beforeAll(() => {
    env.AI_API_KEY = "test";
    network.mockImplementation(
      Object.assign(
        async (...request: Parameters<typeof fetch>) =>
          toModel(request)
            ? new Response(answer, {
                headers: { "content-type": "text/event-stream" },
              })
            : await fetch(...request),
        fetch,
      ),
    );
  });

  beforeEach(async () => {
    await testDb.db.delete(rateLimitTable);
    network.mockClear();
  });

  afterAll(() => {
    env.AI_API_KEY = AI_API_KEY;
    network.mockRestore();
  });

  test.serial(
    "gives each merchant the messages of its plan, even sent at once",
    async () => {
      const [team, other] = await Promise.all([
        createMember(testDb),
        createMember(testDb),
      ]);
      const outcomes = await Promise.all(
        Array.from({ length: 25 }, () => say(team.cookie)),
      );

      expect(outcomes.filter(({ status }) => status === 200)).toHaveLength(20);
      const refused = outcomes.filter(({ status }) => status !== 200);
      expect(refused).toMatchObject(
        Array.from({ length: 5 }, () => limitReached(TEAM_LIMITS.FREE, "FREE")),
      );
      expect(modelCalls()).toHaveLength(20);
      expect(await usedOf(PLATFORM)).toBe(20);
      expect(await say(other.cookie)).toMatchObject({ status: 200 });
    },
  );

  test.serial(
    "a better plan gives the rest of its messages at once, whatever was refused before",
    async () => {
      const { cookie, organizationId } = await createMember(testDb);
      const key = `chat:organization:${organizationId}`;
      await fill(key, 20);
      await say(cookie);
      await say(cookie);
      expect(await say(cookie)).toMatchObject(
        limitReached(TEAM_LIMITS.FREE, "FREE"),
      );

      await setPlan(testDb, organizationId, "PRO");
      expect(await say(cookie)).toMatchObject({ status: 200 });
      expect(await usedOf(key)).toBe(22);
      await testDb.db
        .update(rateLimitTable)
        .set({ count: 100 })
        .where(eq(rateLimitTable.key, key));
      expect(await say(cookie)).toMatchObject(
        limitReached(TEAM_LIMITS.PRO, "PRO"),
      );

      await setPlan(testDb, organizationId, "MAX");
      await testDb.db
        .update(rateLimitTable)
        .set({ count: 299 })
        .where(eq(rateLimitTable.key, key));
      expect(await say(cookie)).toMatchObject({ status: 200 });
      expect(await say(cookie)).toMatchObject(
        limitReached(TEAM_LIMITS.MAX, "MAX"),
      );
    },
  );

  test.serial(
    "shares 5,000 messages between all merchants, even sent at once",
    async () => {
      const [team, other] = await Promise.all([
        createMember(testDb),
        createMember(testDb),
      ]);
      await fill(PLATFORM, 4995);
      const outcomes = await Promise.all(
        Array.from({ length: 10 }, (_, index) =>
          say((index % 2 ? team : other).cookie),
        ),
      );

      expect(outcomes.filter(({ status }) => status === 200)).toHaveLength(5);
      expect(outcomes.filter(({ status }) => status !== 200)).toMatchObject(
        Array.from({ length: 5 }, () =>
          limitReached(PLATFORM_LIMIT, "FREE", "PLATFORM"),
        ),
      );
      expect(modelCalls()).toHaveLength(5);
    },
  );

  test.serial("says when to retry and opens again after 24 hours", async () => {
    const { cookie, organizationId } = await createMember(testDb);
    const key = `chat:organization:${organizationId}`;
    await say(cookie);
    await testDb.db
      .update(rateLimitTable)
      .set({ count: 100 })
      .where(eq(rateLimitTable.key, key));
    const { error } = await say(cookie);
    const { value } = error ?? {};
    expectDefined(value);
    const resetAt = "resetAt" in value ? Date.parse(String(value.resetAt)) : 0;
    expect(Math.abs(resetAt - Date.now() - DAY_MS)).toBeLessThan(60_000);

    await testDb.db
      .update(rateLimitTable)
      .set({ resetAt: sql`now()` })
      .where(eq(rateLimitTable.key, key));
    expect(await say(cookie)).toMatchObject({ status: 200 });
    expect(await usedOf(key)).toBe(1);
  });

  test.serial(
    "refuses a body over the limit of text, whatever fills it, without counting it",
    async () => {
      const { cookie, organizationId } = await createMember(testDb);
      const text = "é".repeat(MAX_CHAT_BYTES / 2);
      const outcomes = await Promise.all(
        [
          { messages: [{ id: "1", role: "user", content: text }] },
          { state: { text } },
          { tools: [{ name: "fill", description: text, parameters: {} }] },
          { extra: text },
        ].map((body) => say(cookie, body)),
      );

      expect(outcomes).toMatchObject(
        outcomes.map(() => ({
          status: 413,
          error: { value: { code: "CHAT_TOO_LONG" } },
        })),
      );
      expect(await usedOf(`chat:organization:${organizationId}`)).toBe(0);
      expect(await usedOf(PLATFORM)).toBe(0);
      expect(
        await say(cookie, {
          state: { text: "a".repeat(MAX_CHAT_BYTES - 10_000) },
        }),
      ).toMatchObject({ status: 200 });
    },
  );

  test.serial("does not count an invalid run or a missing AI key", async () => {
    const { cookie } = await createMember(testDb);
    expect(await say(cookie, { runId: undefined })).toMatchObject({
      status: 400,
    });
    env.AI_API_KEY = undefined;
    expect(await say(cookie)).toMatchObject({ status: 503 });
    env.AI_API_KEY = "test";

    expect(await testDb.db.$count(rateLimitTable)).toBe(0);
    expect(modelCalls()).toHaveLength(0);
  });
});
