import { expect } from "bun:test";

import { env } from "@rechop/server/lib/env";
import { chatAgent } from "@rechop/server/modules/mcp";
import { portable } from "@rechop/server/modules/mcp/tools";
import type { ModelMessage } from "@tanstack/ai";
import { chat } from "@tanstack/ai";
import { openaiCompatibleText } from "@tanstack/ai-openai/compatible";
import type { AnyElysia } from "elysia";

import type { createMember } from "./helper";

const apiKey = env.AI_API_KEY;
if (!apiKey) {
  throw new Error("AI_API_KEY is required to run the MCP evals");
}

export const trials = Number(Bun.env.EVAL_TRIALS ?? 3);
if (!Number.isInteger(trials) || trials < 1) {
  throw new Error("EVAL_TRIALS must be a positive integer");
}

export const judge = (threadId: string) =>
  openaiCompatibleText(Bun.env.EVAL_JUDGE_MODEL ?? "glm-5.4", {
    apiKey,
    baseURL: "https://opencode.ai/inference/go/openai/v1",
    defaultHeaders: { "x-opencode-session": threadId },
  });

type Agent = ReturnType<ReturnType<typeof chatAgent>>;

export interface Call {
  args: Record<string, unknown>;
  error?: unknown;
  name: string;
  result: unknown;
}

const asSent = (tool: Agent["tools"][number]) => {
  const { inputSchema } = tool;
  if (!(inputSchema && "~standard" in inputSchema)) {
    return tool;
  }
  const { jsonSchema, ...rules } = inputSchema["~standard"];
  const sent = (target: Parameters<typeof jsonSchema.input>[0]) =>
    portable(jsonSchema.input(target)) as Record<string, unknown>;
  return {
    ...tool,
    inputSchema: {
      "~standard": { ...rules, jsonSchema: { input: sent, output: sent } },
    },
  };
};

export const asker = (
  api: AnyElysia,
  { organizationId, user }: Awaited<ReturnType<typeof createMember>>,
  clientTools: Agent["tools"] = [],
) => {
  const agents = chatAgent(api);
  return async (question: string, history: ModelMessage[] = []) => {
    const calls: Call[] = [];
    const approvals: { args: unknown; name: string }[] = [];
    const agent = agents({
      apiKey,
      organizationId,
      threadId: crypto.randomUUID(),
      user,
    });
    const { text } = await chat({
      ...agent,
      tools: [...agent.tools, ...clientTools.map(asSent)],
      stream: false,
      messages: [...history, { role: "user", content: question }],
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
          onToolPhaseComplete: (_, { needsApproval }) => {
            approvals.push(
              ...needsApproval.map(({ toolName, input }) => ({
                args: input,
                name: toolName,
              })),
            );
          },
        },
      ],
    });
    return { approvals, calls, text };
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
