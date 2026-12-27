import { afterAll, expect, test } from "bun:test";

import { customerAccountRouter } from "@rechop/server/modules/customer-accounts";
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
  .use(customerAccountRouter)
  .post("/refused", ({ status }) => status(400, "no"));

const send = async (
  path: string,
  body: unknown = {
    messages: [{ id: "1", role: "tool", content: "Jeanne Martin" }],
  },
  headers: Record<string, string> = {},
) => {
  const response = await app.handle(
    new Request(`http://localhost${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(body),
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

test("never logs what a customer types to sign in, nor their token or the address they search", async () => {
  const store = `/stores/${Bun.randomUUIDv7()}`;
  const account = `${store}/account`;
  const token = `rcs_${"t".repeat(43)}`;
  const typed = [
    await send(`${account}/sessions`, {
      email: "jeanne.martin@example.com",
      password: "the password Jeanne typed",
    }),
    await send(
      `${account}/deletion`,
      { code: { id: Bun.randomUUIDv7(), value: "482913" } },
      { authorization: `Bearer ${token}` },
    ),
    await send(
      `${store}/addresses/suggestions`,
      { input: "12 rue de jeanne.martin" },
      { authorization: `Bearer ${token}` },
    ),
  ];
  for (const event of typed) {
    expect(event).not.toContain("jeanne.martin");
    expect(event).not.toContain("the password");
    expect(event).not.toContain("482913");
    expect(event).not.toContain(token);
    expect(event).not.toContain('"body"');
  }
});
