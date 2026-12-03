import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { aiRouter, chatAgent } from "@spice-world/server/modules/mcp";
import { productsRouter } from "@spice-world/server/modules/products";
import { eq } from "drizzle-orm";
import { Elysia } from "elysia";

import { userTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createSessionCookie,
  createTestProducts,
  createTestUser,
  enableTwoFactor,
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

  test("rejects a run with an empty thread id", async () => {
    const cookie = await createSessionCookie(testDb);
    const { error } = await treaty(app, { headers: { cookie } }).chat.post({
      ...run,
      threadId: "",
    });

    expect(error).toMatchObject({ status: 422 });
  });

  test("hands the response text to the model and throws a problem", async () => {
    const adminId = await createTestUser(testDb);
    await enableTwoFactor(testDb, adminId);
    const [admin] = await testDb.db
      .update(userTable)
      .set({ role: "admin" })
      .where(eq(userTable.id, adminId))
      .returning();
    expectDefined(admin);
    const [product] = await createTestProducts(testDb, 1);
    expectDefined(product);
    const deleteProduct = chatAgent(new Elysia().use(productsRouter))({
      apiKey: "unused",
      threadId: "thread",
      user: admin,
    }).tools.find(({ name }) => name === "delete_product");

    expect(await deleteProduct?.execute?.({ id: product.id })).toBe("OK");
    await expect(deleteProduct?.execute?.({ id: product.id })).rejects.toThrow(
      "PRODUCT_NOT_FOUND",
    );
  });
});
