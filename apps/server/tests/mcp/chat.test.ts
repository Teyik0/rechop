import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { aiRouter } from "@spice-world/server/modules/mcp";
import { Elysia } from "elysia";

import { testDb } from "../setup";
import { createSessionCookie } from "../utils/helper";

const app = aiRouter(new Elysia());
const run = {
  threadId: "thread",
  runId: "run",
  state: {},
  messages: [],
  tools: [],
  context: [],
  forwardedProps: {},
};

describe.concurrent("chat", () => {
  test.each([
    ["no run id", { ...run, runId: undefined }],
    [
      "a page tool without a name",
      { ...run, tools: [{ description: "Fill.", parameters: {} }] },
    ],
    [
      "a resume item without a status",
      { ...run, resume: [{ interruptId: "client_tool_1" }] },
    ],
  ])("rejects a run with %s", async (_, body) => {
    const cookie = await createSessionCookie(testDb);
    const { error } = await treaty(app, { headers: { cookie } }).chat.post(
      body,
    );

    expect(error).toMatchObject({
      status: 400,
      value: { code: "INVALID_CHAT_RUN" },
    });
  });

  test("rejects a run with an empty thread id", async () => {
    const cookie = await createSessionCookie(testDb);
    const { error } = await treaty(app, { headers: { cookie } }).chat.post({
      ...run,
      threadId: "",
    });

    expect(error).toMatchObject({ status: 422 });
  });
});
