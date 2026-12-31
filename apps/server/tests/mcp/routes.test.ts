import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { apiUrl, authIssuer, mcpResourceUrl } from "@rechop/server/lib/env";
import { shopMcpResource } from "@rechop/server/lib/hosts/origins";
import { accountRouter } from "@rechop/server/modules/account";
import { cartRouter } from "@rechop/server/modules/carts";
import { categoryRouter } from "@rechop/server/modules/categories";
import { discountRouter } from "@rechop/server/modules/discounts";
import { localeRouter } from "@rechop/server/modules/locales";
import { aiRouter } from "@rechop/server/modules/mcp";
import {
  mcpPlugin,
  routeTools,
  shopTools,
} from "@rechop/server/modules/mcp/tools";
import { ordersRouter } from "@rechop/server/modules/orders";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import { auth } from "@rechop/server/plugins/auth.plugin";
import { eq } from "drizzle-orm";
import { Elysia, t } from "elysia";

import {
  oauthClientTable,
  oauthConsentTable,
  oauthRefreshTokenTable,
  userTable,
} from "../../drizzle/schema";
import { priced, testDb } from "../setup";
import {
  createSession,
  createSessionCookie,
  createTestCategory,
  createTestOrder,
  createTestVariant,
  LOCALE,
  mockRemoteImages,
  mockUtapi,
  named,
  randomLowerString,
  translated,
} from "../utils/helper";
import { SHOP_HOSTS } from "../utils/stores";

const echoRouter = new Elysia().use(mcpPlugin).post(
  "/echo/:id",
  {
    params: t.Object({ id: t.String() }),
    body: t.Object({ text: t.String({ minLength: 1 }) }),
    mcp: {
      name: "echo",
      description: "Echo the id and text.",
    },
  },
  ({ params, body }) => ({ ...params, ...body }),
);

const api = new Elysia()
  .use(localeRouter)
  .use(categoryRouter)
  .use(productsRouter)
  .use(storeRouter)
  .use(ordersRouter)
  .use(discountRouter)
  .use(cartRouter)
  .use(echoRouter);
const app = aiRouter(api);
await mockUtapi();
const remote = await mockRemoteImages();

await auth.api.signJWT({ body: { payload: { sub: "jwks" } } });

const RESOURCE_METADATA = /resource_metadata="[^"]+"/u;

const envelope = {
  "io.modelcontextprotocol/protocolVersion": "2026-07-28",
  "io.modelcontextprotocol/clientCapabilities": {},
  "io.modelcontextprotocol/clientInfo": { name: "test", version: "1.0.0" },
};

const connect = async ({
  kind = "member",
  twoFactorEnabled = true,
  scope = "mcp:read",
  issuer = authIssuer(mcpResourceUrl),
  claimedOrganizationId,
  organization,
}: {
  kind?: "customer" | "member";
  organization?: "shop" | "own";
  twoFactorEnabled?: boolean;
  scope?: string;
  issuer?: string;
  claimedOrganizationId?: string | null;
} = {}) => {
  const { cookie, organizationId, userId } = await createSession(testDb, kind, {
    twoFactor: twoFactorEnabled,
    organization,
  });
  const clientId = crypto.randomUUID();
  await testDb.db.insert(oauthClientTable).values({
    id: clientId,
    clientId,
    name: "Claude",
    redirectUris: ["http://localhost/cb"],
  });
  await testDb.db.insert(oauthConsentTable).values({
    id: crypto.randomUUID(),
    clientId,
    userId,
    referenceId: organizationId,
    scopes: scope.split(" "),
    createdAt: new Date(),
    updatedAt: new Date(),
  });
  const reference =
    claimedOrganizationId === undefined
      ? organizationId
      : claimedOrganizationId;
  const iat = Math.floor(Date.now() / 1000);
  const { token } = await auth.api.signJWT({
    body: {
      payload: {
        sub: userId,
        iss: issuer,
        aud: mcpResourceUrl,
        azp: clientId,
        iat,
        scope,
        ...(reference && { org: reference }),
      },
    },
  });
  return { clientId, cookie, organizationId, token, userId };
};

const rpc = (
  token: string | null,
  method: string,
  params: Record<string, unknown> = {},
) =>
  app.handle(
    new Request(mcpResourceUrl, {
      method: "POST",
      headers: {
        accept: "application/json, text/event-stream",
        "content-type": "application/json",
        "mcp-protocol-version": "2026-07-28",
        "mcp-method": method,
        ...(typeof params.name === "string" && { "mcp-name": params.name }),
        ...(token && { authorization: `Bearer ${token}` }),
      },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method,
        params: { ...params, _meta: envelope },
      }),
    }),
  );

interface RpcResult<T> {
  result: T;
}

const callTool = async (
  token: string,
  name: string,
  args: Record<string, unknown>,
) => {
  const response = await rpc(token, "tools/call", { name, arguments: args });
  const { result } = (await response.json()) as RpcResult<{
    content: [{ text: string }];
    isError: boolean;
  }>;
  return {
    isError: result.isError,
    body: JSON.parse(result.content[0].text),
  };
};

describe.concurrent("MCP", () => {
  test("challenges a request without a token", async () => {
    const response = await rpc(null, "tools/list");

    expect(response.status).toBe(401);
    expect(response.headers.get("www-authenticate")).toContain(
      "resource_metadata=",
    );
  });

  test("refuses an admin token issued by a shop", async () => {
    const { token } = await connect({
      issuer: authIssuer(shopMcpResource(SHOP_HOSTS[0])),
    });

    expect((await rpc(token, "tools/list")).status).toBe(401);
  });

  test("lists the routes marked mcp, with their own input schema", async () => {
    const { token } = await connect();

    const response = await rpc(token, "tools/list");
    const { result } = (await response.json()) as RpcResult<{
      tools: { name: string }[];
    }>;
    const tools = new Map(result.tools.map((tool) => [tool.name, tool]));

    expect([...tools.keys()].sort()).toEqual([
      "add_discount_codes",
      "add_language",
      "count_categories",
      "count_products",
      "create_category",
      "create_discount",
      "create_product",
      "create_store",
      "delete_category",
      "delete_discount",
      "delete_discount_code",
      "delete_product",
      "discount_facets",
      "echo",
      "eu_sales",
      "get_category",
      "get_discount",
      "get_launch_status",
      "get_order",
      "get_product",
      "get_product_by_slug",
      "get_store",
      "list_categories",
      "list_discount_codes",
      "list_discounts",
      "list_languages",
      "list_option_picks",
      "list_orders",
      "list_products",
      "list_stores",
      "move_fulfillment",
      "order_facets",
      "product_facets",
      "remove_language",
      "revenue",
      "search_discount_targets",
      "search_pack_components",
      "send_order_emails",
      "update_category",
      "update_discount",
      "update_fulfillment",
      "update_language",
      "update_order_status",
      "update_product",
      "update_products",
      "update_store",
      "verify_store_site",
    ]);
    expect(tools.get("delete_product")).toMatchObject({
      annotations: { readOnlyHint: false, destructiveHint: true },
    });
    expect(tools.get("create_discount")).toMatchObject({
      annotations: { readOnlyHint: false, destructiveHint: false },
      inputSchema: { required: ["kind", "appliesTo", "translations"] },
    });
    expect(tools.get("update_discount")).toMatchObject({
      inputSchema: { required: expect.arrayContaining(["x_version", "id"]) },
    });
    expect(tools.get("delete_discount_code")).toMatchObject({
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: { required: ["id", "codeId"] },
    });
    expect(tools.get("verify_store_site")).toMatchObject({
      annotations: { readOnlyHint: false, destructiveHint: true },
      inputSchema: { required: ["storeId", "host"] },
    });
    expect(tools.get("get_order")).toMatchObject({
      annotations: { readOnlyHint: true, destructiveHint: false },
    });
    expect(tools.get("update_order_status")).toMatchObject({
      annotations: { readOnlyHint: false, destructiveHint: true },
    });
    expect(tools.get("update_product")).toMatchObject({
      inputSchema: {
        properties: { images: { properties: { update: {}, delete: {} } } },
        required: ["x_version", "id"],
      },
    });
    expect(tools.get("update_product")).toMatchObject({
      description: expect.stringContaining(
        `File fields are not part of this tool: images.create[].file, images.update[].file. To send them, call PATCH ${apiUrl}/products/:id as multipart/form-data.`,
      ),
    });
    expect(tools.get("update_category")).toMatchObject({
      description: expect.stringContaining(
        "File fields are not part of this tool: file.",
      ),
    });
    expect(tools.get("get_order")).not.toMatchObject({
      description: expect.stringContaining("File fields"),
    });
    const { inputSchema } = tools.get("create_product") as unknown as {
      inputSchema: {
        properties: { images: { items: { properties: object } } };
        required: string[];
      };
    };
    expect(inputSchema.required).toEqual([
      "translations",
      "status",
      "variants",
    ]);
    expect(inputSchema.properties.images).toMatchObject({
      type: "array",
      items: { type: "object", required: ["position", "url"] },
    });
    expect(Object.keys(inputSchema.properties.images.items.properties)).toEqual(
      ["ref", "position", "url"],
    );
    expect(tools.get("update_fulfillment")).toMatchObject({
      inputSchema: {
        properties: { status: { anyOf: [{}, {}, {}] } },
        required: ["id", "fulfillmentId", "status"],
      },
    });
    expect(tools.get("move_fulfillment")).toMatchObject({
      annotations: { readOnlyHint: false, destructiveHint: false },
      inputSchema: {
        properties: { items: { type: "array" } },
        required: ["id", "fulfillmentId", "locationId"],
      },
    });
    expect(tools.get("update_category")).not.toMatchObject({
      inputSchema: { properties: { file: {} } },
    });
    expect(tools.get("get_order")).toMatchObject({
      inputSchema: {
        type: "object",
        required: ["id"],
        additionalProperties: false,
      },
    });
    expect(tools.get("list_products")).toMatchObject({
      inputSchema: { properties: { take: { default: 25 } } },
    });
    expect(tools.get("echo")).toMatchObject({
      inputSchema: {
        properties: { id: { type: "string" }, text: { minLength: 1 } },
        required: ["id", "text"],
      },
    });
  });

  test("adds a language offline and keeps it from being the default", async () => {
    const { token } = await connect({ scope: "mcp:write" });
    const added = await callTool(token, "add_language", { code: "nb" });
    expect(added).toEqual({
      isError: false,
      body: { code: "nb", enabled: false, isDefault: false },
    });
    const refused = await callTool(token, "update_language", {
      code: "nb",
      isDefault: true,
    });
    expect(refused.isError).toBe(true);
    expect(JSON.stringify(refused.body)).toContain("LOCALE_DISABLED");
    const { body: languages } = await callTool(token, "list_languages", {});
    expect(languages).toContainEqual(added.body);
  });

  test("keeps the shop tools out of the admin server, without a scope", () => {
    const shop = shopTools(api);
    expect(shop.map(({ name }) => name).toSorted()).toEqual([
      "checkout_cart",
      "get_product",
      "get_product_by_slug",
      "get_shop",
      "list_locations",
      "list_option_picks",
      "list_products",
      "quote_cart",
    ]);
    expect(shop.some((tool) => "scope" in tool)).toBe(false);
    const admin = routeTools(api).map(({ name }) => name);
    expect(admin).not.toContain("quote_cart");
    expect(admin).not.toContain("checkout_cart");
  });

  test("asks a read token to step up before a write tool", async () => {
    const { token } = await connect();

    const [unauthenticated, response] = await Promise.all([
      rpc(null, "tools/list"),
      rpc(token, "tools/call", {
        name: "echo",
        arguments: { id: "1", text: "hi" },
      }),
    ]);
    const challenge = response.headers.get("www-authenticate") ?? "";

    expect(response.status).toBe(403);
    expect(challenge).toContain('error="insufficient_scope"');
    expect(challenge).toContain('scope="mcp:write mcp:read"');
    expect(challenge).toContain(
      unauthenticated.headers
        .get("www-authenticate")
        ?.match(RESOURCE_METADATA)?.[0] ?? "missing",
    );
  });

  test("lets a write token call write and read tools with params and body", async () => {
    const { token } = await connect({ scope: "mcp:write" });

    const [echo, invalid, orders] = await Promise.all([
      callTool(token, "echo", { id: "42", text: "hi" }),
      callTool(token, "echo", { id: "42", text: "" }),
      callTool(token, "list_orders", {}),
    ]);

    expect(echo).toEqual({ isError: false, body: { id: "42", text: "hi" } });
    expect(invalid).toMatchObject({ isError: true, body: { status: 422 } });
    expect(orders.isError).toBe(false);
  });

  test("runs the route as the delegated admin", async () => {
    const { token } = await connect();

    const [byStock, byStatus, oneStatus] = await Promise.all([
      callTool(token, "list_products", { locale: LOCALE, sortBy: "stock" }),
      callTool(token, "list_orders", { status: ["PAID", "PENDING"] }),
      callTool(token, "list_orders", { status: ["PAID"] }),
    ]);

    expect(byStock.isError).toBe(false);
    expect(byStatus.isError).toBe(false);
    expect(oneStatus.isError).toBe(false);
    expect(Array.isArray(byStock.body)).toBe(true);
  });

  test("creates a published product, its images and those of its variants in one call", async () => {
    const [{ token }, category] = await Promise.all([
      connect({ scope: "mcp:write" }),
      createTestCategory({
        testDb,
        attributeCount: 1,
        attributeValueCount: 2,
      }),
    ]);
    const values = category.attributes[0]?.values.map(({ id }) => id) ?? [];
    const cumin = `${import.meta.dir}/../public/cumin.webp`;
    const shared = remote.serveFile(cumin);
    const [jar, bag] = [remote.serveFile(cumin), remote.serveFile(cumin)];
    const created = await callTool(token, "create_product", {
      status: "PUBLISHED",
      categoryId: category.id,
      translations: translated(`mcp pepper ${randomLowerString(8)}`),
      images: [
        { url: jar, position: 0, ref: "jar" },
        { url: bag, position: 1, ref: "bag" },
        { url: shared, position: 2, ref: "shared" },
      ],
      variants: ["jar", "bag"].map((ref, index) => ({
        attributeValueIds: [values[index]],
        prices: priced(500),
        stock: null,
        images: [
          { ref, position: 0 },
          { ref: "shared", position: 1 },
        ],
      })),
    });
    expect(created.isError).toBe(false);
    const ids = created.body.images.map(({ id }: { id: string }) => id);
    expect(ids).toHaveLength(3);
    expect(created.body).toMatchObject({
      status: "PUBLISHED",
      variants: [
        {
          images: [
            { imageId: ids[0], position: 0 },
            { imageId: ids[2], position: 1 },
          ],
        },
        {
          images: [
            { imageId: ids[1], position: 0 },
            { imageId: ids[2], position: 1 },
          ],
        },
      ],
    });

    const [withoutUrl, made] = await Promise.all([
      callTool(token, "create_category", {
        translations: named(`sans image ${randomLowerString(8)}`),
      }),
      callTool(token, "create_category", {
        translations: named(`avec image ${randomLowerString(8)}`),
        url: shared,
      }),
    ]);
    expect(withoutUrl).toMatchObject({
      isError: true,
      body: { detail: "Send the image of the category, as file or url" },
    });
    expect(made).toMatchObject({
      isError: false,
      body: { image: { urlLarge: expect.any(String) } },
    });
  });

  test("runs write tools with a version header, a union body and no file", async () => {
    const [{ token, userId }, variant, category] = await Promise.all([
      connect({ scope: "mcp:write" }),
      createTestVariant(testDb),
      createTestCategory({ testDb }),
    ]);
    const order = await createTestOrder(testDb, userId, "PAID", {
      shipping: "PREPARED",
    });
    const { body: product } = await callTool(token, "get_product", {
      id: variant.productId,
      locale: LOCALE,
    });
    const bySlug = await callTool(token, "get_product_by_slug", {
      slug: product.translations[LOCALE].slug,
      locale: LOCALE,
    });

    const [renamed, missingTracking, shipped, recategorized] =
      await Promise.all([
        callTool(token, "update_product", {
          id: variant.productId,
          x_version: product.version,
          translations: {
            update: [{ locale: LOCALE, name: "renamed spice" }],
          },
        }),
        callTool(token, "update_fulfillment", {
          id: order.id,
          fulfillmentId: order.fulfillmentId,
          status: "SHIPPED",
        }),
        callTool(token, "update_fulfillment", {
          id: order.id,
          fulfillmentId: order.fulfillmentId,
          status: "SHIPPED",
          trackingNumber: "TRACK-42",
        }),
        callTool(token, "update_category", {
          id: category.id,
          x_version: category.version,
          translations: {
            update: [{ locale: LOCALE, name: "renamed category" }],
          },
        }),
      ]);

    const stale = await callTool(token, "update_product", {
      id: variant.productId,
      x_version: product.version,
      translations: { update: [{ locale: LOCALE, name: "stale spice" }] },
    });

    expect(renamed).toMatchObject({
      isError: false,
      body: {
        translations: { [LOCALE]: { name: "renamed spice" } },
        version: product.version + 1,
      },
    });
    expect(stale).toMatchObject({ isError: true, body: { status: 409 } });
    expect(bySlug).toMatchObject({ isError: false, body: { id: product.id } });
    expect(missingTracking).toMatchObject({
      isError: true,
      body: { status: 422 },
    });
    expect(shipped).toMatchObject({
      isError: false,
      body: {
        id: order.id,
        shipping: "SHIPPED",
        fulfillments: [{ status: "SHIPPED", trackingNumber: "TRACK-42" }],
      },
    });
    expect(recategorized).toMatchObject({
      isError: false,
      body: {
        name: { [LOCALE]: "renamed category" },
        version: category.version + 1,
      },
    });
  });

  test("returns the route errors to the client", async () => {
    const { token } = await connect();

    const [invalid, missing, tooMany] = await Promise.all([
      callTool(token, "get_order", { id: "not-a-uuid" }),
      callTool(token, "get_product", {
        id: crypto.randomUUID(),
        locale: LOCALE,
      }),
      callTool(token, "list_products", { locale: LOCALE, take: 1000 }),
    ]);

    expect(invalid).toMatchObject({ isError: true, body: { status: 422 } });
    expect(missing).toMatchObject({ isError: true, body: { status: 404 } });
    expect(tooMany).toMatchObject({ isError: true, body: { status: 422 } });
  });

  test("keeps each tool inside the merchant of its token", async () => {
    const [{ token }, variant, category] = await Promise.all([
      connect({ organization: "own", scope: "mcp:write" }),
      createTestVariant(testDb),
      createTestCategory({ testDb }),
    ]);

    const [product, renamed, deleted, listed, recategorized] =
      await Promise.all([
        callTool(token, "get_product", {
          id: variant.productId,
          locale: LOCALE,
        }),
        callTool(token, "update_product", {
          id: variant.productId,
          x_version: 1,
          translations: { update: [{ locale: LOCALE, name: "taken over" }] },
        }),
        callTool(token, "delete_product", { id: variant.productId }),
        callTool(token, "list_products", { locale: LOCALE }),
        callTool(token, "update_category", {
          id: category.id,
          x_version: category.version,
          translations: { update: [{ locale: LOCALE, name: "taken over" }] },
        }),
      ]);

    for (const refused of [product, renamed, deleted, recategorized]) {
      expect(refused).toMatchObject({ isError: true, body: { status: 404 } });
    }
    expect(listed).toEqual({ isError: false, body: [] });
  });

  test("lets an admin whose ban expired in, but not a banned one", async () => {
    const [expired, banned] = await Promise.all([connect(), connect()]);
    await Promise.all([
      testDb.db
        .update(userTable)
        .set({ banned: true, banExpires: new Date(Date.now() - 60_000) })
        .where(eq(userTable.id, expired.userId)),
      testDb.db
        .update(userTable)
        .set({ banned: true, banExpires: new Date(Date.now() + 60_000) })
        .where(eq(userTable.id, banned.userId)),
    ]);

    const [expiredResponse, bannedResponse] = await Promise.all([
      rpc(expired.token, "tools/list"),
      rpc(banned.token, "tools/list"),
    ]);

    expect(expiredResponse.status).toBe(200);
    expect(bannedResponse.status).toBe(403);
  });

  test("forbids a customer and a member without two-factor", async () => {
    const [customer, noTwoFactor] = await Promise.all([
      connect({ kind: "customer" }),
      connect({ twoFactorEnabled: false }),
    ]);

    const [customerResponse, noTwoFactorResponse] = await Promise.all([
      rpc(customer.token, "tools/list"),
      rpc(noTwoFactor.token, "tools/list"),
    ]);

    expect(customerResponse.status).toBe(403);
    expect(noTwoFactorResponse.status).toBe(403);
  });

  test("forbids a token without an organization, or for one its user did not consent to", async () => {
    const other = await connect({ organization: "own" });
    const [missing, foreign] = await Promise.all([
      connect({ claimedOrganizationId: null }),
      connect({ claimedOrganizationId: other.organizationId }),
    ]);

    const [missingResponse, foreignResponse] = await Promise.all([
      rpc(missing.token, "tools/list"),
      rpc(foreign.token, "tools/list"),
    ]);

    expect(missingResponse.status).toBe(403);
    expect(foreignResponse.status).toBe(403);
  });

  test("revoking an app removes its consent, revokes its tokens and cuts MCP", async () => {
    const { clientId, cookie, organizationId, token, userId } = await connect();
    await testDb.db.insert(oauthRefreshTokenTable).values({
      id: crypto.randomUUID(),
      token: crypto.randomUUID(),
      clientId,
      userId,
      scopes: ["mcp:read"],
      createdAt: new Date(),
      expiresAt: new Date(Date.now() + 60_000),
    });
    const account = treaty(accountRouter, { headers: { cookie } });

    expect((await rpc(token, "tools/list")).status).toBe(200);
    expect((await account.account.apps.get()).data).toEqual([
      {
        clientId,
        name: "Claude",
        scopes: ["mcp:read"],
        createdAt: expect.any(Date),
      },
    ]);

    const { data } = await account.account.apps({ clientId }).delete();
    expect(data).toEqual({ clientId });

    const [refreshTokens, apps, mcp, again] = await Promise.all([
      testDb.db
        .select({ revoked: oauthRefreshTokenTable.revoked })
        .from(oauthRefreshTokenTable)
        .where(eq(oauthRefreshTokenTable.clientId, clientId)),
      account.account.apps.get(),
      rpc(token, "tools/list"),
      account.account.apps({ clientId }).delete(),
    ]);
    expect(refreshTokens).toEqual([{ revoked: expect.any(Date) }]);
    expect(apps.data).toEqual([]);
    expect(mcp.status).toBe(403);
    expect(again.error).toMatchObject({
      status: 404,
      value: { code: "APP_NOT_FOUND" },
    });

    await testDb.db.insert(oauthConsentTable).values({
      id: crypto.randomUUID(),
      clientId,
      userId,
      referenceId: organizationId,
      scopes: ["mcp:read"],
      createdAt: new Date(Date.now() + 1000),
      updatedAt: new Date(Date.now() + 1000),
    });
    expect((await rpc(token, "tools/list")).status).toBe(403);
  });

  test("refuses dynamic client registration", async () => {
    const response = await auth.handler(
      new Request(`${authIssuer(mcpResourceUrl)}/oauth2/register`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ redirect_uris: ["http://localhost/cb"] }),
      }),
    );

    expect(response.status).toBe(403);
  });

  test("refuses the consent of a customer and of a member without two-factor", async () => {
    const [customer, member] = await Promise.all([
      createSessionCookie(testDb, "customer"),
      createSession(testDb, "member", { twoFactor: false }),
    ]);

    await Promise.all(
      [customer, member.cookie].map((cookie) =>
        expect(
          auth.api.oauth2Consent({
            headers: { cookie },
            body: { accept: true },
          }),
        ).rejects.toMatchObject({ body: { code: "MCP_MEMBER_REQUIRED" } }),
      ),
    );
  });
});
