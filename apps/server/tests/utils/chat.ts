import { expect } from "bun:test";

import { env } from "@spice-world/server/lib/env";
import { chatAgent } from "@spice-world/server/modules/mcp";
import type { Scope } from "@spice-world/server/modules/mcp/tools";
import { chat } from "@tanstack/ai";
import { eq } from "drizzle-orm";
import type { AnyElysia } from "elysia";

import { userTable } from "../../drizzle/schema";
import type { TestDatabase } from "./db-manager";
import { createTestUser, enableTwoFactor, expectDefined } from "./helper";

const apiKey = env.AI_API_KEY;
if (!apiKey) {
  throw new Error("AI_API_KEY is required to run the MCP evals");
}

export const trials = Number(Bun.env.EVAL_TRIALS ?? 3);
if (!Number.isInteger(trials) || trials < 1) {
  throw new Error("EVAL_TRIALS must be a positive integer");
}

export const createAdmin = async (testDb: TestDatabase) => {
  const adminId = await createTestUser(testDb);
  await enableTwoFactor(testDb, adminId);
  const [admin] = await testDb.db
    .update(userTable)
    .set({ role: "admin" })
    .where(eq(userTable.id, adminId))
    .returning();
  expectDefined(admin);
  return admin;
};

type Agent = ReturnType<ReturnType<typeof chatAgent>>;

export interface Call {
  args: Record<string, unknown>;
  error?: unknown;
  name: string;
  result: unknown;
}

export const asker = (
  api: AnyElysia,
  user: Awaited<ReturnType<typeof createAdmin>>,
  clientTools: Agent["tools"] = [],
) => {
  const agents = {
    "mcp:read": chatAgent(api),
    "mcp:write": chatAgent(api, "mcp:write"),
  };
  return async (question: string, scope: Scope = "mcp:read") => {
    const calls: Call[] = [];
    const agent = agents[scope]({
      apiKey,
      threadId: crypto.randomUUID(),
      user,
    });
    const { text } = await chat({
      ...agent,
      tools: [...agent.tools, ...clientTools],
      stream: false,
      messages: [{ role: "user", content: question }],
      middleware: [
        {
          onAfterToolCall: (_, { toolCall, toolName, result, error }) => {
            calls.push({
              args: JSON.parse(toolCall.function.arguments),
              error,
              name: toolName,
              result,
            });
          },
        },
      ],
    });
    return { calls, text };
  };
};

const isProblem = (result: unknown) =>
  typeof result === "object" &&
  result !== null &&
  "status" in result &&
  typeof result.status === "number";

export const expectCalls = (
  calls: Call[],
  {
    expected,
    forbid = [],
    maxCalls,
  }: { expected: string[]; forbid?: string[]; maxCalls: number },
) => {
  const names = calls.map(({ name }) => name);
  expect(names).toEqual(expect.arrayContaining(expected));
  expect(names.filter((name) => forbid.includes(name))).toEqual([]);
  expect(names.slice(maxCalls)).toEqual([]);
  expect(calls.filter(({ result }) => isProblem(result))).toEqual([]);
  expect(calls.filter(({ error }) => error)).toEqual([]);
};
