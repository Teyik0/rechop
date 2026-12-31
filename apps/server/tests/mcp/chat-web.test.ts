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
import { categoryRouter } from "@rechop/server/modules/categories";
import { aiRouter } from "@rechop/server/modules/mcp";
import {
  MAX_WEB_RESULT_CHARS,
  MAX_WEB_RESULTS,
} from "@rechop/server/modules/mcp/constants";
import { PLANS } from "@rechop/server/modules/subscriptions/constants";
import { like } from "drizzle-orm";
import { Elysia } from "elysia";

import { rateLimitTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import { createMember } from "../utils/helper";

const app = aiRouter(new Elysia().use(categoryRouter));
const SEARCH_URL = "https://opencode.ai/console/api/websearch";

const chunk = (delta: object, finish: "stop" | "tool_calls") =>
  `data: ${JSON.stringify({
    id: "answer",
    object: "chat.completion.chunk",
    created: 0,
    model: "model",
    choices: [{ index: 0, delta, finish_reason: finish }],
  })}\n\ndata: [DONE]\n\n`;

const searches = (query: string) =>
  chunk(
    {
      tool_calls: [
        {
          index: 0,
          id: "call",
          type: "function",
          function: {
            name: "search_web",
            arguments: JSON.stringify({ query }),
          },
        },
      ],
    },
    "tool_calls",
  );

const run = {
  threadId: "thread",
  runId: "run",
  state: {},
  tools: [],
  context: [],
  forwardedProps: {},
};

const page = (index: number) => ({
  url: `https://example.com/${index}`,
  title: `Page ${index}`,
  content: "x".repeat(MAX_WEB_RESULT_CHARS + 1),
  time: { published: Date.UTC(2026, 10, 3) },
});

describe("chat web search", () => {
  const { AI_API_KEY } = env;
  const { fetch } = globalThis;
  const network = spyOn(globalThis, "fetch");
  const answers: string[] = [];
  const received: string[] = [];
  const searched: { authorization: string | null; body: unknown }[] = [];
  let web = () => Response.json({ providerID: "opencode", results: [] });

  beforeAll(() => {
    env.AI_API_KEY = "test";
    network.mockImplementation(
      Object.assign(async (...[input, init]: Parameters<typeof fetch>) => {
        const request = new Request(input as Request, init);
        if (request.url === SEARCH_URL) {
          searched.push({
            authorization: request.headers.get("authorization"),
            body: await request.json(),
          });
          return web();
        }
        if (!request.url.startsWith("https://opencode.ai/")) {
          return await fetch(request);
        }
        received.push(await request.text());
        return new Response(
          answers.shift() ?? chunk({ content: "Hi" }, "stop"),
          { headers: { "content-type": "text/event-stream" } },
        );
      }, fetch),
    );
  });

  beforeEach(async () => {
    await testDb.db.delete(rateLimitTable);
    answers.length = 0;
    received.length = 0;
    searched.length = 0;
  });

  afterAll(() => {
    env.AI_API_KEY = AI_API_KEY;
    network.mockRestore();
  });

  const ask = async (cookie: string, query: string) => {
    answers.push(searches(query));
    const body = {
      ...run,
      messages: [
        { id: crypto.randomUUID(), role: "user", content: "Look it up" },
      ],
    };
    const { data, error } = await treaty(app, {
      headers: { cookie },
    }).chat.post(body);
    expect(error).toBeNull();
    await Array.fromAsync(data as unknown as AsyncIterable<unknown>);
    return JSON.parse(received.at(-1) ?? "").messages.at(-1);
  };

  const counted = async (organizationId: string) =>
    Object.fromEntries(
      (
        await testDb.db
          .select()
          .from(rateLimitTable)
          .where(like(rateLimitTable.key, "web-search:%"))
      ).map(({ count, key, resetAt }) => [
        key.replace(organizationId, "team"),
        resetAt > new Date() ? count : 0,
      ]),
    );

  test.serial(
    "gives the model a few passages with their addresses, and counts one search",
    async () => {
      const { cookie, organizationId } = await createMember(testDb);
      web = () =>
        Response.json({
          providerID: "opencode",
          results: [
            { url: "https://example.com/bare", time: { published: 1e20 } },
            ...Array.from({ length: 7 }, (_, index) => page(index)),
          ],
        });
      const told = await ask(cookie, " cumin price ");

      expect(searched).toEqual([
        { authorization: "Bearer test", body: { query: "cumin price" } },
      ]);
      expect(told.role).toBe("tool");
      const results = JSON.parse(told.content);
      expect(results).toHaveLength(MAX_WEB_RESULTS);
      expect(results[0]).toEqual({ url: "https://example.com/bare" });
      expect(results[1]).toEqual({
        url: "https://example.com/0",
        title: "Page 0",
        published: "2026-11-03",
        content: "x".repeat(MAX_WEB_RESULT_CHARS),
      });
      expect(await counted(organizationId)).toEqual({
        "web-search:organization:team": 1,
        "web-search:platform:": 1,
      });
    },
  );

  test.serial.each([
    ["is off", () => new Response("{}", { status: 404 })],
    ["answers something else", () => Response.json({ results: "none" })],
    [
      "gives an address that is not a page",
      () => Response.json({ results: [{ url: "javascript:alert(1)" }] }),
    ],
  ])(
    "answers without the web when the search %s, and counts nothing",
    async (_, answer) => {
      const { cookie, organizationId } = await createMember(testDb);
      web = answer;
      const told = await ask(cookie, "cumin price");

      expect(told.content).toContain("Web search does not answer right now");
      expect(told.content).not.toContain("javascript");
      expect(await counted(organizationId)).toEqual({
        "web-search:organization:team": 0,
        "web-search:platform:": 0,
      });
    },
  );

  test.serial("stops at the searches of the plan, team by team", async () => {
    web = () => Response.json({ results: [page(0)] });
    const [{ cookie, organizationId }, other] = await Promise.all([
      createMember(testDb),
      createMember(testDb),
    ]);
    await testDb.db.insert(rateLimitTable).values({
      key: `web-search:organization:${organizationId}`,
      count: PLANS.FREE.searches - 1,
      resetAt: new Date(Date.now() + 60_000),
    });

    expect((await ask(cookie, "the last one")).content).toContain("Page 0");
    expect((await ask(cookie, "one too many")).content).toContain(
      `its ${PLANS.FREE.searches} web searches of the day`,
    );
    expect(searched).toHaveLength(1);
    expect((await ask(other.cookie, "another team")).content).toContain(
      "Page 0",
    );
  });

  test.serial("stops at the searches of every merchant", async () => {
    const { cookie, organizationId } = await createMember(testDb);
    await testDb.db.insert(rateLimitTable).values({
      key: "web-search:platform:",
      count: 500,
      resetAt: new Date(Date.now() + 60_000),
    });

    expect((await ask(cookie, "cumin price")).content).toContain(
      "daily limit for all merchants",
    );
    expect(searched).toHaveLength(0);
    expect(
      (await counted(organizationId))["web-search:organization:team"],
    ).toBe(0);
  });
});
