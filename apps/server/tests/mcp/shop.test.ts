import { afterAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PROXY_SECRET_HEADER, SHOPPER_IP_HEADER } from "@rechop/server/client";
import { eq } from "drizzle-orm";
import { Elysia } from "elysia";

import { localeTable, rateLimitTable } from "../../drizzle/schema";
import { spiceWorldStoreId, termsId, testDb } from "../setup";

const PROXY_SECRET = "a-proxy-secret-long-enough-for-the-env-schema";
Bun.env.PROXY_SECRET = PROXY_SECRET;
const { LIMITS } = await import("@rechop/server/lib/rate-limit");
const { shopMcpResource } = await import("@rechop/server/lib/hosts/origins");
const { cartRouter } = await import("@rechop/server/modules/carts");
const { legalRouter } = await import("@rechop/server/modules/legal");
const { localeRouter } = await import("@rechop/server/modules/locales");
const { aiRouter } = await import("@rechop/server/modules/mcp");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { productsRouter } = await import("@rechop/server/modules/products");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { foreignProduct } = await import("../utils/foreign");
const { guestAt, guestEmail, orderRow } = await import("../utils/guests");
const helper = await import("../utils/helper");
const { createSessionCookie, createTestVariant, delivery, LOCALE, mockStripe } =
  helper;
const expectDefined: typeof helper.expectDefined = helper.expectDefined;
const { serveDomains, SHOP_HOSTS } = await import("../utils/stores");

const app = aiRouter(
  new Elysia()
    .use(localeRouter)
    .use(productsRouter)
    .use(storeRouter)
    .use(ordersRouter)
    .use(cartRouter)
    .use(legalRouter),
);

const stripe = await mockStripe();
afterAll(() => stripe.restore());

const [shopHost] = SHOP_HOSTS;
const shopMcp = shopMcpResource(shopHost);
const shop = new URL(shopMcp).origin;
const HTTPS_URL = /^https:/u;
const ENGLISH = "en" as const;

const network = () =>
  `2001:db8:${Array.from({ length: 2 }, () => Math.floor(Math.random() * 65_535).toString(16)).join(":")}`;

const rpc = (
  resource: string,
  method: string,
  params: Record<string, unknown> = {},
  { from = `${network()}::1`, headers = {} } = {},
) =>
  app.handle(
    new Request(resource, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": method,
        ...(typeof params.name === "string" && { "mcp-name": params.name }),
        [SHOPPER_IP_HEADER]: from,
        [PROXY_SECRET_HEADER]: PROXY_SECRET,
        ...headers,
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: {
          ...params,
          _meta: {
            "io.modelcontextprotocol/protocolVersion": "2026-07-28",
            "io.modelcontextprotocol/clientCapabilities": {},
            "io.modelcontextprotocol/clientInfo": {
              name: "test",
              version: "1.0.0",
            },
          },
        },
      }),
    }),
  );

const LEGACY = "2025-06-18";

const legacy = (
  body: unknown,
  {
    from = `${network()}::1`,
    headers = {},
    method = "POST",
    resource = shopMcp,
  }: {
    from?: string;
    headers?: Record<string, string>;
    method?: string;
    resource?: string;
  } = {},
) =>
  app.handle(
    new Request(resource, {
      method,
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        ...(method === "POST" && { "mcp-protocol-version": LEGACY }),
        [SHOPPER_IP_HEADER]: from,
        [PROXY_SECRET_HEADER]: PROXY_SECRET,
        ...headers,
      },
      ...(method === "POST" && { body: JSON.stringify(body) }),
    }),
  );

const answerOf = async (response: Response) => {
  const text = await response.text();
  const data = response.headers.get("content-type")?.includes("event-stream")
    ? text
        .split("\n")
        .filter((line) => line.startsWith("data: "))
        .map((line) => line.slice("data: ".length))
        .join("")
    : text;
  return JSON.parse(data) as {
    error?: { code: number; data?: { code?: string } };
    result?: {
      content?: [{ text: string }];
      isError?: boolean;
      protocolVersion?: string;
      tools?: { name: string }[];
    };
  };
};

const legacyCall = async (
  from: string,
  name: string,
  args: Record<string, unknown>,
) => {
  const { result } = await answerOf(
    await legacy(
      {
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name, arguments: args },
      },
      { from },
    ),
  );
  expectDefined(result?.content);
  return {
    isError: Boolean(result.isError),
    body: JSON.parse(result.content[0].text),
  };
};

interface Tool {
  annotations: { readOnlyHint: boolean };
  inputSchema: {
    properties: Record<string, { properties?: Record<string, unknown> }>;
    required: string[];
  };
  name: string;
}

const toolsOf = async (resource = shopMcp) => {
  const response = await rpc(resource, "tools/list");
  expect(response.status).toBe(200);
  const { result } = (await response.json()) as { result: { tools: Tool[] } };
  return result.tools;
};

const agentAt = (resource = shopMcp, from = `${network()}::1`) => {
  const call = async (
    name: string,
    args: Record<string, unknown> = {},
    headers: Record<string, string> = {},
  ) => {
    const response = await rpc(
      resource,
      "tools/call",
      { name, arguments: args },
      { from, headers },
    );
    expect(response.status).toBe(200);
    const { error, result } = (await response.json()) as {
      error?: { message: string };
      result?: { isError?: boolean; content: [{ text: string }] };
    };
    if (!result) {
      return { isError: true, body: error };
    }
    const [{ text }] = result.content;
    const parsed: unknown = text.startsWith("{") ? JSON.parse(text) : text;
    return { isError: Boolean(result.isError), body: parsed };
  };
  return { call, from };
};

const buyer = () => ({ email: guestEmail(), name: "Camille Durand" });

const servedStore = async (
  name = "Autre boutique",
  locale: typeof LOCALE | typeof ENGLISH = LOCALE,
) => {
  const handle = `shop-${crypto.randomUUID().slice(0, 8)}`;
  const { data: store, error } = await treaty(storeRouter, {
    headers: { cookie: await createSessionCookie(testDb) },
  }).stores.post({
    name,
    currency: "EUR",
    prices: { shareWith: spiceWorldStoreId },
    handle,
    locales: [locale],
    defaultLocale: locale,
  });
  expect(error).toBeNull();
  expectDefined(store);
  const host = `${handle}.example.com`;
  await serveDomains(testDb, store.id, { add: [host] });
  return { id: store.id, mcp: shopMcpResource(host) };
};

describe.concurrent("shop MCP without sign-in", () => {
  test("serves the shop tools to an agent that sends no token", async () => {
    const tools = await toolsOf();
    expect(tools.map(({ name }) => name).toSorted()).toEqual([
      "checkout_cart",
      "get_legal",
      "get_product",
      "get_product_by_slug",
      "get_shop",
      "list_locations",
      "list_option_picks",
      "list_products",
      "quote_cart",
    ]);
    for (const { inputSchema } of tools) {
      expect(inputSchema.properties).not.toHaveProperty("storeId");
    }
    const quote = tools.find(({ name }) => name === "quote_cart");
    expect(quote?.annotations.readOnlyHint).toBe(true);
    const checkout = tools.find(({ name }) => name === "checkout_cart");
    expectDefined(checkout);
    expect(checkout.annotations.readOnlyHint).toBe(false);
    expect(checkout.inputSchema.required).toContain("guest");
    for (const absent of [
      "items",
      "discountCode",
      "returnUrl",
      "cancelUrl",
      "withdrawalUrl",
    ]) {
      expect(checkout.inputSchema.properties).not.toHaveProperty(absent);
    }
    expect(
      Object.keys(
        checkout.inputSchema.properties.guest?.properties ?? {},
      ).toSorted(),
    ).toEqual(["discountCode", "email", "items", "name", "replaces"]);
  });

  test("lets an agent find a product, price it and get the payment link of a guest order", async () => {
    const variant = await createTestVariant(testDb, { price: 800, stock: 5 });
    const { call } = agentAt();
    const { body: store } = await call("get_shop");
    expect(store).toMatchObject({
      locales: [{ code: LOCALE, isDefault: true }],
    });
    const { body: product } = await call("get_product", {
      locale: LOCALE,
      id: variant.productId,
    });
    expect(product).toMatchObject({
      variants: [{ id: variant.id, price: 800, stockState: "in" }],
    });
    const items = [{ variantId: variant.id, quantity: 2 }];
    const { body: quote } = await call("quote_cart", {
      locale: LOCALE,
      items,
    });
    expect(quote).toMatchObject({
      lines: [{ quantity: 2, totalPrice: 1600 }],
      currency: "EUR",
      blockedBy: null,
    });
    const { body: legal } = (await call("get_legal", { locale: LOCALE })) as {
      body: { terms: { id: string } };
    };
    expect(legal.terms.id).toBe(termsId);
    const quoted = quote as {
      totalAmount: number;
      shipping: { maxDays: number };
    };
    const guest = { ...buyer(), items };
    const placed = await call("checkout_cart", {
      locale: LOCALE,
      guest,
      delivery,
      termsId,
      expected: {
        total: quoted.totalAmount,
        currency: "EUR",
        maxDays: quoted.shipping.maxDays,
      },
    });
    expect(placed).toMatchObject({
      isError: false,
      body: {
        checkoutUrl: expect.stringMatching(HTTPS_URL),
        order: { status: "PENDING", delivery, termsId, placedBy: "mcp" },
      },
    });
    const { order } = placed.body as { order: { id: string } };
    expect(stripe.create).toHaveBeenCalledWith(
      expect.objectContaining({
        customer_email: guest.email,
        success_url: `${shop}/${LOCALE}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${shop}/${LOCALE}/cart`,
        metadata: expect.objectContaining({ orderId: order.id }),
      }),
      expect.objectContaining({
        stripeAccount: `acct_test_${testDb.shopOrganizationId}`,
      }),
    );
    expect(await orderRow(order.id)).toMatchObject({
      status: "PENDING",
      customerId: null,
      guestId: expect.any(String),
      buyerEmail: guest.email,
      placedBy: "mcp",
      withdrawalUrl: `${shop}/${LOCALE}/withdrawal`,
    });

    const replaced = await call("checkout_cart", {
      locale: LOCALE,
      guest: { ...guest, replaces: order.id },
      delivery,
      termsId,
    });
    expect(replaced.isError).toBe(false);
    expect(await orderRow(order.id)).toMatchObject({ status: "CANCELLED" });
  });

  test("leaves an order placed on the shop's site to the site", async () => {
    const variant = await createTestVariant(testDb);
    const order = await guestAt().order({
      items: [{ variantId: variant.id, quantity: 1 }],
    });
    expect((await orderRow(order.id)).placedBy).toBeNull();
  });

  test("ignores a token the agent sends", async () => {
    const { call } = agentAt();
    expect(
      await call("get_shop", {}, { authorization: "Bearer not-a-token" }),
    ).toMatchObject({ isError: false, body: { id: spiceWorldStoreId } });
  });

  test("publishes no sign-in for the shop", async () => {
    const metadata = await app.handle(
      new Request(`${shop}/.well-known/oauth-protected-resource/shop/mcp`),
    );
    expect(metadata.status).toBe(404);
    const listed = await rpc(shopMcp, "tools/list");
    expect(listed.headers.get("www-authenticate")).toBeNull();
  });

  test("serves no shop on a host that is not a store's", async () => {
    const response = await rpc("http://api.internal/shop/mcp", "tools/list");
    expect(response.status).toBe(404);
  });

  test("orders for nobody but the guest the agent names", async () => {
    const variant = await createTestVariant(testDb);
    expect(
      await agentAt().call(
        "checkout_cart",
        {
          locale: LOCALE,
          items: [{ variantId: variant.id, quantity: 1 }],
          delivery,
          termsId,
        },
        { cookie: await createSessionCookie(testDb, "customer") },
      ),
    ).toMatchObject({ isError: true, body: { code: "BUYER_REQUIRED" } });
  });

  test("has no tool that reads a buyer", async () => {
    const { call } = agentAt();
    const calls = await Promise.all(
      ["get_cart", "update_cart", "list_account_orders"].map((name) =>
        call(name),
      ),
    );
    for (const refused of calls) {
      expect(refused).toMatchObject({ isError: true });
    }
  });

  test("keeps the agent in the store of the host it called", async () => {
    const other = await servedStore();
    expect(
      await agentAt().call("get_shop", { storeId: other.id }),
    ).toMatchObject({ body: { id: spiceWorldStoreId } });
    expect(
      await agentAt(other.mcp).call("get_shop", { storeId: spiceWorldStoreId }),
    ).toMatchObject({ body: { id: other.id } });
  });

  test("refuses the product of another merchant like an unknown one", async () => {
    const { variantId } = await foreignProduct();
    const { call } = agentAt();
    expect(
      await call("checkout_cart", {
        locale: LOCALE,
        guest: { ...buyer(), items: [{ variantId, quantity: 1 }] },
        delivery,
        termsId,
      }),
    ).toMatchObject({
      isError: true,
      body: { code: "VARIANT_NOT_AVAILABLE" },
    });
  });

  test("serves each shop its own languages, on its own domain", async () => {
    await testDb.db
      .insert(localeTable)
      .values({ code: ENGLISH, searchConfig: "english", enabled: true })
      .onConflictDoNothing();
    const english = await servedStore("English shop", ENGLISH);
    expect(await agentAt(english.mcp).call("get_shop")).toMatchObject({
      body: { id: english.id, locales: [{ code: ENGLISH, isDefault: true }] },
    });
    expect(await agentAt().call("get_shop")).toMatchObject({
      body: { locales: [{ code: LOCALE, isDefault: true }] },
    });
  });

  test("introduces itself as the store it serves, its name quoted as data", async () => {
    const { mcp } = await servedStore('Le "Comptoir" des épices');
    const discover = await rpc(mcp, "server/discover");
    const { result } = (await discover.json()) as {
      result: { instructions: string };
    };
    expect(result.instructions).toStartWith(
      'You shop for a customer of the store named "Le \\"Comptoir\\" des épices".\n',
    );
    expect(result.instructions).toContain("\nNobody signs in here");
    expect(result.instructions).not.toContain("signed-in");
  });

  test("serves an agent that still speaks the 2025 protocol", async () => {
    const from = `${network()}::1`;
    const initialized = await answerOf(
      await legacy(
        {
          jsonrpc: "2.0",
          id: 1,
          method: "initialize",
          params: {
            protocolVersion: LEGACY,
            capabilities: {},
            clientInfo: { name: "old-agent", version: "1.0.0" },
          },
        },
        { from },
      ),
    );
    expect(initialized.result?.protocolVersion).toBe(LEGACY);
    const listed = await answerOf(
      await legacy(
        { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
        { from },
      ),
    );
    expect(listed.result?.tools?.map(({ name }) => name)).toContain(
      "checkout_cart",
    );
    expect(listed.result?.tools?.map(({ name }) => name)).not.toContain(
      "get_cart",
    );
    const variant = await createTestVariant(testDb, { price: 700 });
    const items = [{ variantId: variant.id, quantity: 1 }];
    expect(
      await legacyCall(from, "quote_cart", { locale: LOCALE, items }),
    ).toMatchObject({ isError: false, body: { lines: [{ totalPrice: 700 }] } });
    const placed = await legacyCall(from, "checkout_cart", {
      locale: LOCALE,
      guest: { ...buyer(), items },
      delivery,
      termsId,
    });
    expect(placed).toMatchObject({
      isError: false,
      body: {
        checkoutUrl: expect.stringMatching(HTTPS_URL),
        order: { status: "PENDING", placedBy: "mcp" },
      },
    });
    const [agentOrders] = await testDb.db
      .select()
      .from(rateLimitTable)
      .where(
        eq(
          rateLimitTable.key,
          `checkout:agent:${spiceWorldStoreId}:${from.slice(0, -"::1".length)}`,
        ),
      );
    expect(agentOrders?.count).toBe(1);
  });

  test("keeps each 2025 agent in the store of the host it called", async () => {
    const other = await servedStore();
    const shopOf = async (resource: string, storeId: string) => {
      const { result } = await answerOf(
        await legacy(
          {
            jsonrpc: "2.0",
            id: 1,
            method: "tools/call",
            params: { name: "get_shop", arguments: { storeId } },
          },
          { resource, headers: { authorization: "Bearer someone-else" } },
        ),
      );
      expectDefined(result?.content);
      return JSON.parse(result.content[0].text).id;
    };
    const asked = Array.from({ length: 10 }, (_, index) =>
      index % 2
        ? shopOf(other.mcp, spiceWorldStoreId)
        : shopOf(shopMcp, other.id),
    );
    expect(await Promise.all(asked)).toEqual(
      Array.from({ length: 10 }, (_, index) =>
        index % 2 ? other.id : spiceWorldStoreId,
      ),
    );
  });

  test("counts a batch no further than the SDK serves it", async () => {
    const prefix = network();
    const list = (id: number) => ({
      jsonrpc: "2.0",
      id,
      method: "tools/list",
      params: {},
    });
    await legacy(
      Array.from({ length: 500 }, (_, id) => list(id)),
      { from: `${prefix}::1` },
    );
    const [row] = await testDb.db
      .select()
      .from(rateLimitTable)
      .where(
        eq(
          rateLimitTable.key,
          `shop-mcp:network:${spiceWorldStoreId}:${prefix}`,
        ),
      );
    expect(row?.count).toBe(100);
  });

  test("closes the 2025 session routes of the shop", async () => {
    const [opened, closed] = await Promise.all([
      legacy(undefined, { method: "GET" }),
      legacy(undefined, { method: "DELETE" }),
    ]);
    expect([opened.status, closed.status]).toEqual([405, 405]);
  });

  test("counts each message of a batch against the network's calls", async () => {
    const prefix = network();
    const key = `shop-mcp:network:${spiceWorldStoreId}:${prefix}`;
    const list = (id: number) => ({
      jsonrpc: "2.0",
      id,
      method: "tools/list",
      params: {},
    });
    expect((await legacy(list(1), { from: `${prefix}::1` })).status).toBe(200);
    await testDb.db
      .update(rateLimitTable)
      .set({ count: LIMITS["shop-mcp:network"].max - 2 })
      .where(eq(rateLimitTable.key, key));
    const batch = await legacy([list(2), list(3), list(4)], {
      from: `${prefix}::2`,
    });
    expect(batch.status).toBe(429);
    expect(await batch.json()).toMatchObject({
      error: { data: { code: "SHOP_MCP_LIMIT_REACHED" } },
    });
  });

  test("refuses a network over its calls to a shop, and only there", async () => {
    const prefix = network();
    const key = `shop-mcp:network:${spiceWorldStoreId}:${prefix}`;
    const { max } = LIMITS["shop-mcp:network"];
    const known = await rpc(
      shopMcp,
      "tools/list",
      {},
      { from: `${prefix}::1` },
    );
    expect(known.status).toBe(200);
    const [row] = await testDb.db
      .select()
      .from(rateLimitTable)
      .where(eq(rateLimitTable.key, key));
    expectDefined(row);
    await testDb.db
      .update(rateLimitTable)
      .set({ count: max })
      .where(eq(rateLimitTable.key, key));
    const refused = await rpc(
      shopMcp,
      "tools/list",
      {},
      { from: `${prefix}::2` },
    );
    expect(refused.status).toBe(429);
    expect(Number(refused.headers.get("retry-after"))).toBeGreaterThan(0);
    expect(await refused.json()).toMatchObject({
      error: { data: { code: "SHOP_MCP_LIMIT_REACHED" } },
    });
    const other = await servedStore();
    const otherShop = await rpc(
      other.mcp,
      "tools/list",
      {},
      { from: `${prefix}::3` },
    );
    expect(otherShop.status).toBe(200);
    const otherNetwork = await rpc(shopMcp, "tools/list");
    expect(otherNetwork.status).toBe(200);
  });

  test("counts the orders of agents apart from the site's guests", async () => {
    const prefix = network();
    const variant = await createTestVariant(testDb, { stock: 10 });
    const items = [{ variantId: variant.id, quantity: 1 }];
    const guest = buyer();
    const order = (from: string) =>
      agentAt(shopMcp, from).call("checkout_cart", {
        locale: LOCALE,
        guest: { ...guest, items },
        delivery,
        termsId,
      });
    const sessionsOf = () =>
      stripe.create.mock.calls.filter(
        ([params]) => params?.customer_email === guest.email,
      ).length;
    expect((await order(`${prefix}::1`)).isError).toBe(false);
    const key = `checkout:agent:${spiceWorldStoreId}:${prefix}`;
    await testDb.db
      .update(rateLimitTable)
      .set({ count: LIMITS["checkout:agent"].max })
      .where(eq(rateLimitTable.key, key));
    const sessions = sessionsOf();
    expect(sessions).toBe(1);
    expect(await order(`${prefix}::2`)).toMatchObject({
      isError: true,
      body: { code: "CHECKOUT_LIMIT_REACHED" },
    });
    expect(sessionsOf()).toBe(sessions);
    const site = await guestAt(spiceWorldStoreId, {
      [SHOPPER_IP_HEADER]: `${prefix}::3`,
      [PROXY_SECRET_HEADER]: PROXY_SECRET,
    }).ask({ items });
    expect(site.error).toBeNull();
  });

  test("refuses an agent that tries many discount codes", async () => {
    const variant = await createTestVariant(testDb);
    const { call } = agentAt();
    const items = [{ variantId: variant.id, quantity: 1 }];
    const tries = await Promise.all(
      Array.from({ length: LIMITS["discount:user"].max + 1 }, (_, index) =>
        call("quote_cart", {
          locale: LOCALE,
          items,
          discountCode: `NOPE${index}X${Date.now()}`,
        }),
      ),
    );
    expect(tries).toContainEqual(
      expect.objectContaining({
        isError: true,
        body: expect.objectContaining({ code: "DISCOUNT_ATTEMPTS_EXCEEDED" }),
      }),
    );
  });
});
