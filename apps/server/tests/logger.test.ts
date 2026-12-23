import { afterAll, expect, test } from "bun:test";

import { aiRouter } from "@rechop/server/modules/mcp";
import { loggerPlugin } from "@rechop/server/plugins/logger.plugin";
import { Elysia } from "elysia";
import { initLogger } from "evlog";

import { waitFor } from "./utils/helper";

const events: Record<string, unknown>[] = [];
initLogger({
  silent: true,
  drain: ({ event }) => {
    events.push(event);
  },
});
afterAll(() => initLogger({ enabled: false }));

const app = new Elysia()
  .use(loggerPlugin)
  .use(aiRouter(new Elysia()))
  .post("/refused", ({ status }) => status(400, "no"));

const send = async (path: string) => {
  const response = await app.handle(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        messages: [{ id: "1", role: "tool", content: "Jeanne Martin" }],
      }),
    }),
  );
  expect(response.status).toBeGreaterThanOrEqual(400);
  const logged = () => events.find((event) => event.path === path);
  await waitFor(() => Promise.resolve(expect(logged()).toBeDefined()));
  return JSON.stringify(logged());
};

test("logs the body of a refused request, but never the conversation of a refused chat", async () => {
  expect(await send("/refused")).toContain("Jeanne Martin");
  for (const path of ["/chat", "/chat/"]) {
    // biome-ignore lint/performance/noAwaitInLoops: events are found by path, one request at a time
    const event = await send(path);
    expect(event).not.toContain("Jeanne Martin");
    expect(event).not.toContain('"body"');
  }
});
