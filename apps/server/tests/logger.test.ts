import { afterAll, expect, test } from "bun:test";

import { redact } from "@rechop/server/lib/observability/evlog";
import { carrierRouter } from "@rechop/server/modules/carriers";
import { cartRouter } from "@rechop/server/modules/carts";
import { aiRouter } from "@rechop/server/modules/mcp";
import { loggerPlugin } from "@rechop/server/plugins/logger.plugin";
import { Elysia } from "elysia";
import { initLogger } from "evlog";

import { spiceWorldStoreId, testDb } from "./setup";
import { near } from "./utils/boxtal";
import { createSessionCookie, waitFor } from "./utils/helper";

const events: Record<string, unknown>[] = [];
initLogger({
  silent: true,
  redact,
  drain: ({ event }) => {
    events.push(event);
  },
});
afterAll(() => initLogger({ enabled: false }));

const app = new Elysia()
  .use(loggerPlugin)
  .use(aiRouter(new Elysia()))
  .use(carrierRouter)
  .use(cartRouter)
  .post("/refused", ({ status }) => status(400, "no"));

const exchange = async (
  path: string,
  body: object | string = {
    messages: [{ id: "1", role: "tool", content: "Jeanne Martin" }],
  },
  { cookie = "", method = "POST" } = {},
) => {
  const before = events.length;
  const response = await app.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: { "content-type": "application/json", cookie },
      body: body instanceof Blob ? body : JSON.stringify(body),
    }),
  );
  expect(response.status).toBeGreaterThanOrEqual(400);
  const logged = () =>
    events.slice(before).find((event) => event.path === path);
  await waitFor(() => Promise.resolve(expect(logged()).toBeDefined()));
  return { answer: await response.text(), event: JSON.stringify(logged()) };
};

const send = async (...sent: Parameters<typeof exchange>) =>
  (await exchange(...sent)).event;

test.serial(
  "logs the body of a refused request, but never the conversation of a refused chat",
  async () => {
    expect(await send("/refused")).toContain("Jeanne Martin");
    for (const path of ["/chat", "/chat/"]) {
      // biome-ignore lint/performance/noAwaitInLoops: events are found by path, one request at a time
      const event = await send(path);
      expect(event).not.toContain("Jeanne Martin");
      expect(event).not.toContain('"body"');
    }
  },
);

test.serial(
  "never logs nor answers the keys of a carrier account, even mistyped or misplaced",
  async () => {
    const cookie = await createSessionCookie(testDb);
    const keys = { accessKey: "MYACCESS with a space", secretKey: "MYSECRET" };
    const bodies = [keys, [keys], { data: keys }, JSON.stringify(keys)];
    for (const body of bodies) {
      // biome-ignore lint/performance/noAwaitInLoops: events are found by path, one request at a time
      const { answer, event } = await exchange("/carrier-account", body, {
        cookie,
        method: "PUT",
      });
      expect(event).toContain('"status":422');
      expect(JSON.parse(answer)).toMatchObject({ status: 422, on: "body" });
      for (const text of [answer, event]) {
        expect(text).not.toContain("MYACCESS");
        expect(text).not.toContain("MYSECRET");
      }
    }
  },
);

test.serial("never logs the text of a body that is not JSON", async () => {
  const cookie = await createSessionCookie(testDb);
  for (const { body, method, path } of [
    {
      body: '{"accessKey":"key","secretKey":MYSECRET}',
      method: "PUT",
      path: "/carrier-account",
    },
    {
      body: '{"delivery":{"recipient":{"lastName":MYSECRET}}}',
      method: "POST",
      path: `/stores/${spiceWorldStoreId}/checkout`,
    },
  ]) {
    // biome-ignore lint/performance/noAwaitInLoops: events are found by path, one request at a time
    const { event } = await exchange(path, new Blob([body]), {
      cookie,
      method,
    });
    expect(event).toContain('"status":400');
    expect(event).not.toContain("MYSECRET");
  }
});

test.serial(
  "never logs where a customer looks for a relay point, nor who collects the parcel",
  async () => {
    const cookie = await createSessionCookie(testDb, "customer");
    const search = await send(
      `/stores/${spiceWorldStoreId}/relay-points`,
      { near: { ...near, postalCode: "MYPOSTCODE" } },
      { cookie },
    );
    const checkout = await send(
      `/stores/${spiceWorldStoreId}/checkout`,
      {
        delivery: {
          method: "RELAY",
          point: { network: "CHRONOPOST", code: "3654X", near },
          recipient: {
            firstName: "Jeanne",
            lastName: "Martin",
            phone: "MYPHONE",
          },
        },
      },
      { cookie },
    );
    for (const event of [search, checkout]) {
      expect(event).toContain('"status":422');
      for (const secret of ["MYPOSTCODE", "Mercière", "Jeanne", "MYPHONE"]) {
        expect(event).not.toContain(secret);
      }
    }
  },
);
