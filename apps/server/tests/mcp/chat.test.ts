import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { aiRouter, chatAgent } from "@spice-world/server/modules/mcp";
import { organizationRouter } from "@spice-world/server/modules/organizations";
import { productsRouter } from "@spice-world/server/modules/products";
import { Elysia } from "elysia";

import { testDb } from "../setup";
import {
  createMember,
  createSession,
  createSessionCookie,
  createTestProducts,
  expectDefined,
} from "../utils/helper";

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

  test("refuses a customer and a member without two-factor", async () => {
    const [customer, unverified] = await Promise.all([
      createSessionCookie(testDb, "customer"),
      createSession(testDb, "member", { twoFactor: false }),
    ]);
    const [asCustomer, asUnverified] = await Promise.all([
      treaty(app, { headers: { cookie: customer } }).chat.post(run),
      treaty(app, { headers: { cookie: unverified.cookie } }).chat.post(run),
    ]);

    expect(asCustomer.error).toMatchObject({
      status: 403,
      value: { code: "MEMBER_REQUIRED" },
    });
    expect(asUnverified.error).toMatchObject({
      status: 403,
      value: { code: "TWO_FACTOR_SETUP_REQUIRED" },
    });
  });

  test("refuses an API key, even one with every scope", async () => {
    const { cookie } = await createMember(testDb);
    const { data: key, error } = await treaty(organizationRouter, {
      headers: { cookie },
    }).organization["api-keys"].post({
      name: "agent",
      scopes: ["mcp:read", "mcp:write"],
      expiresInDays: 1,
    });
    expectDefined(key);
    expect(error).toBeNull();

    const response = await treaty(app, {
      headers: { "x-api-key": key.key },
    }).chat.post(run);

    expect(response.error).toMatchObject({ status: 401 });
  });

  test("rejects a run with an empty thread id", async () => {
    const cookie = await createSessionCookie(testDb);
    const { error } = await treaty(app, { headers: { cookie } }).chat.post({
      ...run,
      threadId: "",
    });

    expect(error).toMatchObject({ status: 422 });
  });

  test("hands the response text to the model and throws a problem", async () => {
    const { organizationId, user } = await createMember(testDb);
    const [product] = await createTestProducts(testDb, 1);
    expectDefined(product);
    const deleteProduct = chatAgent(new Elysia().use(productsRouter))({
      apiKey: "unused",
      organizationId,
      threadId: "thread",
      user,
    }).tools.find(({ name }) => name === "delete_product");

    expect(await deleteProduct?.execute?.({ id: product.id })).toBe("OK");
    await expect(deleteProduct?.execute?.({ id: product.id })).rejects.toThrow(
      "PRODUCT_NOT_FOUND",
    );
  });
});
