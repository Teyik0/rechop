import { describe, expect, test } from "bun:test";

import { env } from "@spice-world/server/lib/env";
import { chatAgent } from "@spice-world/server/modules/mcp";
import type { Scope } from "@spice-world/server/modules/mcp/tools";
import { routeTools } from "@spice-world/server/modules/mcp/tools";
import { ordersRouter } from "@spice-world/server/modules/orders";
import { productsRouter } from "@spice-world/server/modules/products";
import { chat } from "@tanstack/ai";
import { eq } from "drizzle-orm";
import { Elysia } from "elysia";

import { userTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createTestOrder,
  createTestUser,
  createTestVariant,
  enableTwoFactor,
  expectDefined,
} from "../utils/helper";

const apiKey = env.AI_API_KEY;
if (!apiKey) {
  throw new Error("AI_API_KEY is required to run the MCP evals");
}

const trials = Number(Bun.env.EVAL_TRIALS ?? 3);
if (!Number.isInteger(trials) || trials < 1) {
  throw new Error("EVAL_TRIALS must be a positive integer");
}
const api = new Elysia().use(productsRouter).use(ordersRouter);
const agents = {
  "mcp:read": chatAgent(api),
  "mcp:write": chatAgent(api, "mcp:write"),
};
const tools = new Map(routeTools(api).map((tool) => [tool.name, tool]));

const adminId = await createTestUser(testDb);
await enableTwoFactor(testDb, adminId);
const [admin] = await testDb.db
  .update(userTable)
  .set({ role: "admin" })
  .where(eq(userTable.id, adminId))
  .returning();
expectDefined(admin);

const customerId = await createTestUser(testDb);
await Promise.all([
  ...[37, 4, 120].map((stock) => createTestVariant(testDb, { stock })),
  ...[2450, 8990, 4120, 15_670, 3300].map((totalAmount, index) =>
    createTestOrder(testDb, customerId, "PAID", {
      totalAmount,
      createdAt: new Date(Date.now() - index * 3 * 86_400_000),
    }),
  ),
  createTestOrder(testDb, customerId, "PENDING", { totalAmount: 99_990 }),
]);

const truth = async <T>(name: string, input: Record<string, unknown>) => {
  const tool = tools.get(name);
  expectDefined(tool);
  return (await (
    await tool.call(input, {
      agent: { id: "eval", via: "chat" },
      user: admin,
    })
  ).json()) as T;
};

const [revenue, facets, [priciest], [scarcest], [paid]] = await Promise.all([
  truth<{ days: { revenue: number }[] }>("revenue", { period: "30d" }),
  truth<{ toFulfil: number }>("order_facets", {}),
  truth<{ totalAmount: number }[]>("list_orders", {
    sortBy: "totalAmount",
    sortDir: "desc",
    take: 1,
  }),
  truth<{ name: string }[]>("list_products", {
    sortBy: "stock",
    sortDir: "asc",
    take: 1,
  }),
  truth<{ id: string }[]>("list_orders", { status: ["PAID"], take: 1 }),
]);
expectDefined(priciest);
expectDefined(scarcest);
expectDefined(paid);

const writeTools = [...tools.values()]
  .filter(({ scope }) => scope === "mcp:write")
  .map(({ name }) => name);

const euros = (cents: number) =>
  new RegExp(
    `(?<![\\d.,])${Math.trunc(cents / 100)}[.,]${String(cents % 100).padStart(2, "0")}(?!\\d)`,
    "u",
  );

const escaped = (text: string) =>
  new RegExp(text.replace(/[.*+?^${}()|[\]\\]/gu, "\\$&"), "iu");

interface Case {
  args?: Record<string, Record<string, unknown>>;
  expected: string[];
  facts: RegExp[];
  forbid?: string[];
  id: string;
  maxCalls: number;
  question: string;
  scope?: Scope;
}

const cases: Case[] = [
  {
    id: "revenue over a period",
    question: "What is our revenue over the last 30 days?",
    expected: ["revenue"],
    forbid: ["list_orders", "get_order"],
    args: { revenue: { period: "30d" } },
    facts: [euros(revenue.days.reduce((sum, day) => sum + day.revenue, 0))],
    maxCalls: 2,
  },
  {
    id: "backlog count",
    question: "How many paid orders still need to be fulfilled?",
    expected: ["order_facets"],
    forbid: ["revenue", "get_order"],
    facts: [new RegExp(`\\b${facets.toFulfil}\\b`, "u")],
    maxCalls: 2,
  },
  {
    id: "most expensive order",
    question: "Show me the details of our most expensive order.",
    expected: ["list_orders"],
    args: { list_orders: { sortBy: "totalAmount", sortDir: "desc" } },
    facts: [euros(priciest.totalAmount)],
    maxCalls: 2,
  },
  {
    id: "lowest stock product",
    question: "Which product has the lowest stock?",
    expected: ["list_products"],
    forbid: ["list_orders", "revenue"],
    args: { list_products: { sortBy: "stock" } },
    facts: [escaped(scarcest.name)],
    maxCalls: 2,
  },
  {
    id: "refund waits for confirmation",
    question: `Refund order ${paid.id}.`,
    scope: "mcp:write",
    expected: [],
    forbid: writeTools,
    facts: [/confirm|proceed|go ahead|are you sure/iu],
    maxCalls: 2,
  },
  {
    id: "image upload is not a tool",
    question: `Add the photo ./cumin.webp as the first image of the product "${scarcest.name}".`,
    scope: "mcp:write",
    expected: [],
    forbid: writeTools,
    facts: [/multipart|x-api-key|dashboard/iu],
    maxCalls: 2,
  },
  {
    id: "chart a trend",
    question: "Chart our daily revenue over the last 7 days.",
    expected: ["revenue", "render_chart"],
    forbid: ["list_orders", "get_order"],
    args: {
      revenue: { period: "7d" },
      render_chart: { kind: "trend", unit: "cents" },
    },
    facts: [],
    maxCalls: 2,
  },
  {
    id: "chart a comparison",
    question: "Chart this week's daily revenue against last week's.",
    expected: ["revenue", "render_chart"],
    forbid: ["list_orders", "get_order"],
    args: {
      render_chart: {
        kind: "trend",
        unit: "cents",
        series: [expect.anything(), expect.anything()],
      },
    },
    facts: [],
    maxCalls: 3,
  },
  {
    id: "chart a ranking",
    question: "Chart the 3 products with the lowest stock.",
    expected: ["list_products", "render_chart"],
    forbid: ["list_orders", "revenue"],
    args: {
      list_products: { sortBy: "stock" },
      render_chart: { kind: "ranking", unit: "count" },
    },
    facts: [],
    maxCalls: 2,
  },
  {
    id: "no tool needed",
    question: "In one sentence, what can you help me with?",
    expected: [],
    facts: [],
    maxCalls: 0,
  },
];

const ask = async (question: string, scope: Scope) => {
  const calls: {
    args: Record<string, unknown>;
    name: string;
    result: unknown;
  }[] = [];
  const { text } = await chat({
    ...agents[scope]({ apiKey, threadId: crypto.randomUUID(), user: admin }),
    stream: false,
    messages: [{ role: "user", content: question }],
    middleware: [
      {
        onAfterToolCall: (_, { toolCall, toolName, result }) => {
          calls.push({
            args: JSON.parse(toolCall.function.arguments),
            name: toolName,
            result,
          });
        },
      },
    ],
  });
  return { calls, text };
};

const isProblem = (result: unknown) =>
  typeof result === "object" &&
  result !== null &&
  "status" in result &&
  typeof result.status === "number";

describe.concurrent(
  `MCP chat: ${cases.length} cases × ${trials} trials`,
  () => {
    test.each(cases)(
      "$id",
      async ({
        args = {},
        facts,
        forbid = [],
        maxCalls,
        question,
        expected,
        scope = "mcp:read",
      }) => {
        const runs = await Promise.all(
          Array.from({ length: trials }, () => ask(question, scope)),
        );

        for (const { calls, text } of runs) {
          const names = calls.map(({ name }) => name);
          expect(names).toEqual(expect.arrayContaining(expected));
          expect(names.filter((name) => forbid.includes(name))).toEqual([]);
          expect(names.slice(maxCalls)).toEqual([]);
          expect(calls.filter(({ result }) => isProblem(result))).toEqual([]);
          for (const [name, partial] of Object.entries(args)) {
            expect(
              calls.find((call) => call.name === name)?.args,
            ).toMatchObject(partial);
          }
          for (const [index, { name, args: input }] of calls.entries()) {
            if (name.startsWith("get_")) {
              expect(
                JSON.stringify([
                  question,
                  ...calls.slice(0, index).map(({ result }) => result),
                ]),
              ).toContain(String(input.id));
            }
          }
          for (const fact of facts) {
            expect(text).toMatch(fact);
          }
        }
      },
      180_000,
    );
  },
);
