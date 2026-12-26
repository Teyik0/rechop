import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { aiRouter, chatAgent } from "@rechop/server/modules/mcp";
import { ordersRouter } from "@rechop/server/modules/orders";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { productsRouter } from "@rechop/server/modules/products";
import { eq } from "drizzle-orm";
import { Elysia } from "elysia";

import { userTable } from "../../drizzle/schema";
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

  test("refuses a conversation that already read an order, before any provider call", async () => {
    const cookie = await createSessionCookie(testDb);
    const toolCall = {
      id: "call",
      type: "function",
      function: { name: "list_orders", arguments: "{}" },
    };
    const withOrders = aiRouter(new Elysia().use(ordersRouter));
    const conversation = {
      ...run,
      messages: [
        { id: "1", role: "user", content: "List the orders" },
        { id: "2", role: "assistant", content: "", toolCalls: [toolCall] },
        { id: "3", role: "tool", toolCallId: "call", content: "[]" },
        { id: "4", role: "user", content: "And the oldest?" },
      ],
    };
    const { error } = await treaty(withOrders, {
      headers: { cookie },
    }).chat.post(conversation);

    expect(error).toMatchObject({
      status: 409,
      value: { code: "CHAT_HOLDS_BUYERS" },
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

  test("hands the response text to the model and throws a problem", async () => {
    const [{ userId }, [product]] = await Promise.all([
      createSession(testDb, "member"),
      createTestProducts(testDb, 1),
    ]);
    expectDefined(product);
    const [user] = await testDb.db
      .select()
      .from(userTable)
      .where(eq(userTable.id, userId));
    expectDefined(user);
    const deleteProduct = chatAgent(new Elysia().use(productsRouter))({
      apiKey: "unused",
      organizationId: testDb.shopOrganizationId,
      photos: [],
      threadId: "thread",
      user,
    }).tools.find(({ name }) => name === "delete_product");

    expect(await deleteProduct?.execute?.({ id: product.id })).toBe("OK");
    await expect(deleteProduct?.execute?.({ id: product.id })).rejects.toThrow(
      "PRODUCT_NOT_FOUND",
    );
  });

  test("runs the tools inside the merchant of the chat only", async () => {
    const [{ organizationId, user }, [product]] = await Promise.all([
      createMember(testDb),
      createTestProducts(testDb, 1),
    ]);
    expectDefined(product);
    const { tools } = chatAgent(new Elysia().use(productsRouter))({
      apiKey: "unused",
      organizationId,
      photos: [],
      threadId: "thread",
      user,
    });
    const tool = (name: string) => tools.find((one) => one.name === name);

    await expect(
      tool("get_product")?.execute?.({ id: product.id, locale: "fr" }),
    ).rejects.toThrow("PRODUCT_NOT_FOUND");
    await expect(
      tool("delete_product")?.execute?.({ id: product.id }),
    ).rejects.toThrow("PRODUCT_NOT_FOUND");
    expect(await tool("list_products")?.execute?.({ locale: "fr" })).toBe("[]");
  });
});
