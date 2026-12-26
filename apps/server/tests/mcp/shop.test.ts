import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  setSystemTime,
  test,
} from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { authIssuer, mcpResourceUrl } from "@rechop/server/lib/env";
import { shopMcpResource } from "@rechop/server/lib/hosts/origins";
import { carrierRouter } from "@rechop/server/modules/carriers";
import { cartRouter } from "@rechop/server/modules/carts";
import { legalRouter } from "@rechop/server/modules/legal";
import { localeRouter } from "@rechop/server/modules/locales";
import { aiRouter } from "@rechop/server/modules/mcp";
import { ordersRouter } from "@rechop/server/modules/orders";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { platformRouter } from "@rechop/server/modules/platform";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import { OAUTH_PAGES } from "@rechop/server/oauth-pages";
import { auth } from "@rechop/server/plugins/auth.plugin";
import { eq, inArray } from "drizzle-orm";
import { Elysia } from "elysia";

import {
  localeTable,
  oauthClientResourceTable,
  oauthClientTable,
  oauthConsentTable,
  oauthRefreshTokenTable,
  oauthResourceTable,
} from "../../drizzle/schema";
import { spiceWorldStoreId, termsId, testDb } from "../setup";
import { boxtalAccount, LOCKER, near } from "../utils/boxtal";
import { browserOn, comeBackFromGoogle } from "../utils/browser";
import {
  createSession,
  createSessionCookie,
  createTestVariant,
  delivery,
  enableTwoFactor,
  expectDefined,
  LOCALE,
  mockStripe,
  randomLowerString,
} from "../utils/helper";
import { serveDomains, SHOP_HOSTS } from "../utils/stores";

const app = aiRouter(
  new Elysia()
    .use(localeRouter)
    .use(productsRouter)
    .use(storeRouter)
    .use(ordersRouter)
    .use(cartRouter)
    .use(legalRouter)
    .use(carrierRouter),
);

const stripe = await mockStripe();
afterAll(() => stripe.restore());

await auth.api.signJWT({ body: { payload: { sub: "jwks" } } });

const shopMcpResourceUrls = SHOP_HOSTS.map(shopMcpResource);
const [shopMcpResourceUrl, otherShopMcpResourceUrl] = shopMcpResourceUrls;
expectDefined(shopMcpResourceUrl);
expectDefined(otherShopMcpResourceUrl);
const REDIRECT_URI = "http://localhost/cb";
const HTTPS_URL = /^https:/u;
const ENGLISH = "en" as const;
const ENGLISH_SHOP_HOST = "localhost:4174";

beforeAll(async () => {
  await testDb.db
    .insert(localeTable)
    .values({ code: ENGLISH, searchConfig: "english", enabled: true });
});
const RESOURCE_METADATA = /resource_metadata="(?<url>[^"]+)"/u;

const base64url = (bytes: ArrayBuffer) =>
  Buffer.from(bytes).toString("base64url");

const registerClient = async (extra: string[] = []) => {
  await auth.handler(new Request(`${authIssuer(mcpResourceUrl)}/ok`));
  const resources = await testDb.db
    .select({ identifier: oauthResourceTable.identifier })
    .from(oauthResourceTable)
    .where(
      inArray(oauthResourceTable.identifier, [
        shopMcpResourceUrl,
        mcpResourceUrl,
      ]),
    );
  expect(resources).toHaveLength(2);
  const clientId = crypto.randomUUID();
  await testDb.db.insert(oauthClientTable).values({
    id: clientId,
    clientId,
    name: "Shopping agent",
    redirectUris: [REDIRECT_URI],
    tokenEndpointAuthMethod: "none",
    grantTypes: ["authorization_code", "refresh_token"],
    responseTypes: ["code"],
    requirePKCE: true,
  });
  await testDb.db.insert(oauthClientResourceTable).values(
    [...shopMcpResourceUrls, mcpResourceUrl, ...extra].map((resourceId) => ({
      id: crypto.randomUUID(),
      clientId,
      resourceId,
      createdAt: new Date(),
    })),
  );
  return clientId;
};

let caller = 0;
const newCallerAddress = () => {
  caller += 1;
  return `198.22.0.${caller}`;
};

const authorize = async (
  cookie: string,
  clientId: string,
  {
    scope,
    resource,
    ...prompt
  }: { prompt?: string; scope: string; resource: string },
) => {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)).buffer);
  const challenge = base64url(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  );
  const authorizeUrl = new URL(`${authIssuer(resource)}/oauth2/authorize`);
  for (const [key, value] of Object.entries({
    response_type: "code",
    client_id: clientId,
    redirect_uri: REDIRECT_URI,
    scope,
    resource,
    state: "state",
    code_challenge: challenge,
    code_challenge_method: "S256",
    ...prompt,
  })) {
    authorizeUrl.searchParams.set(key, value);
  }
  const redirect = await auth.handler(
    new Request(authorizeUrl.href, {
      headers: { cookie, "cf-connecting-ip": newCallerAddress() },
    }),
  );
  const pageUrl = new URL(
    String(redirect.headers.get("location")),
    authorizeUrl,
  );
  return { oauthQuery: pageUrl.search.slice(1), pageUrl, verifier };
};

const consent = (cookie: string, oauthQuery: string, resource: string) =>
  auth.handler(
    new Request(`${authIssuer(resource)}/oauth2/consent`, {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        "cf-connecting-ip": newCallerAddress(),
      },
      body: JSON.stringify({ accept: true, oauth_query: oauthQuery }),
    }),
  );

const exchange = async (
  clientId: string,
  redirectUrl: string,
  verifier: string,
  resource: string,
  headers: Record<string, string> = {},
) => {
  const code = new URL(redirectUrl).searchParams.get("code");
  expectDefined(code);
  const response = await auth.handler(
    new Request(`${authIssuer(resource)}/oauth2/token`, {
      method: "POST",
      headers: {
        "content-type": "application/x-www-form-urlencoded",
        "cf-connecting-ip": newCallerAddress(),
        ...headers,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code,
        redirect_uri: REDIRECT_URI,
        client_id: clientId,
        code_verifier: verifier,
        resource,
      }),
    }),
  );
  const { access_token: token } = (await response.json()) as {
    access_token: string;
  };
  return token;
};

const dpopProof = async (
  keys: CryptoKeyPair,
  htu: string,
  accessToken?: string,
) => {
  const encoded = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString("base64url");
  const { crv, kty, x, y } = await crypto.subtle.exportKey(
    "jwk",
    keys.publicKey,
  );
  const signingInput = `${encoded({ alg: "ES256", typ: "dpop+jwt", jwk: { crv, kty, x, y } })}.${encoded(
    {
      htm: "POST",
      htu,
      jti: crypto.randomUUID(),
      iat: Math.floor(Date.now() / 1000),
      ...(accessToken && {
        ath: base64url(
          await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(accessToken),
          ),
        ),
      }),
    },
  )}`;
  const signature = await crypto.subtle.sign(
    { name: "ECDSA", hash: "SHA-256" },
    keys.privateKey,
    new TextEncoder().encode(signingInput),
  );
  return `${signingInput}.${base64url(signature)}`;
};

const connectAgent = async (
  cookie: string,
  scope: string,
  resource: string,
) => {
  const clientId = await registerClient();
  const { oauthQuery, verifier } = await authorize(cookie, clientId, {
    scope,
    resource,
  });
  const consented = await consent(cookie, oauthQuery, resource);
  const { url } = (await consented.json()) as { url: string };
  return await exchange(clientId, url, verifier, resource);
};

const connectCustomer = async (
  scope = "shop:read shop:write",
  role: "customer" | "member" = "customer",
  resource = shopMcpResourceUrl,
) => {
  const cookie = await createSessionCookie(testDb, role);
  const clientId = await registerClient(
    shopMcpResourceUrls.includes(resource) ? [] : [resource],
  );
  const { oauthQuery, verifier } = await authorize(cookie, clientId, {
    scope,
    resource,
  });
  const consented = await consent(cookie, oauthQuery, resource);
  expect(consented.status).toBe(200);
  const { url } = (await consented.json()) as { url: string };
  return {
    clientId,
    cookie,
    token: await exchange(clientId, url, verifier, resource),
  };
};

const offerRelay = async () => {
  const owner = { headers: { cookie: await createSessionCookie(testDb) } };
  const { error } = await treaty(carrierRouter, owner)["carrier-account"].put(
    boxtalAccount(),
  );
  expect(error).toBeNull();
  const store = treaty(storeRouter, owner).stores({
    storeId: spiceWorldStoreId,
  });
  const { data } = await store.get();
  expectDefined(data);
  const priced = await store.patch(
    {
      shipping: {
        update: [{ country: "FR", amount: 500, maxDays: 5, relayAmount: 390 }],
      },
    },
    { headers: { "x-version": data.version } },
  );
  expect(priced.error).toBeNull();
};

const rpc = (
  resource: string,
  token: string | null,
  method: string,
  params: Record<string, unknown> = {},
  headers: Record<string, string> = {},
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
        ...(token && { authorization: `Bearer ${token}` }),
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

describe.concurrent("shop MCP", () => {
  test("publishes its own protected resource metadata", async () => {
    const challenge = await rpc(shopMcpResourceUrl, null, "tools/list");
    expect(challenge.status).toBe(401);
    const metadataUrl = RESOURCE_METADATA.exec(
      String(challenge.headers.get("www-authenticate")),
    )?.groups?.url;
    expectDefined(metadataUrl);
    const metadata = await app.handle(new Request(metadataUrl));
    expect(await metadata.json()).toMatchObject({
      resource: shopMcpResourceUrl,
      authorization_servers: [authIssuer(shopMcpResourceUrl)],
      bearer_methods_supported: ["header"],
      scopes_supported: ["shop:read", "shop:write"],
    });
  });

  test("advertises only the admin scopes on the admin resource", async () => {
    const url = new URL(
      "/.well-known/oauth-protected-resource/mcp",
      mcpResourceUrl,
    ).href;
    const generated = await auth.handler(new Request(url));
    const served = await app.handle(new Request(url));
    expect(await served.json()).toEqual({
      ...((await generated.json()) as Record<string, unknown>),
      scopes_supported: ["mcp:read", "mcp:write"],
    });
  });

  test("lets a customer consent and fill the cart through an agent", async () => {
    const { clientId, cookie, token } = await connectCustomer();
    const list = await rpc(shopMcpResourceUrl, token, "tools/list");
    const { result } = (await list.json()) as {
      result: { tools: { name: string; inputSchema: unknown }[] };
    };
    expect(
      result.tools.find(({ name }) => name === "update_cart")?.inputSchema,
    ).toMatchObject({
      properties: {
        items: {
          properties: {
            add: {
              items: {
                properties: {
                  selections: {
                    items: {
                      properties: { optionId: {}, variantId: {}, quantity: {} },
                    },
                  },
                },
              },
            },
            set: { items: { properties: { id: {}, quantity: {} } } },
            remove: { items: { format: "uuid" } },
          },
        },
      },
    });
    expect(result.tools.map(({ name }) => name).sort()).toEqual([
      "checkout_cart",
      "find_relay_points",
      "get_cart",
      "get_legal",
      "get_product",
      "get_product_by_slug",
      "get_shop",
      "list_locations",
      "list_option_picks",
      "list_products",
      "update_cart",
    ]);
    for (const { inputSchema } of result.tools) {
      expect(inputSchema).not.toMatchObject({ properties: { storeId: {} } });
    }
    const checkout = result.tools.find(({ name }) => name === "checkout_cart");
    for (const filled of ["guest", "returnUrl", "cancelUrl", "withdrawalUrl"]) {
      expect(checkout?.inputSchema).not.toMatchObject({
        properties: { [filled]: {} },
      });
      expect(JSON.stringify(checkout?.inputSchema)).not.toContain(
        `"${filled}"`,
      );
    }
    const profile = await rpc(shopMcpResourceUrl, token, "tools/call", {
      name: "get_shop",
      arguments: {},
    });
    const listed = (await profile.json()) as {
      result: { isError: boolean; content: [{ text: string }] };
    };
    expect(listed.result.isError).toBe(false);
    expect(JSON.parse(listed.result.content[0].text)).toMatchObject({
      name: "Spice World",
      locales: [{ code: LOCALE, isDefault: true }],
    });

    const variant = await createTestVariant(testDb, { price: 800 });
    const call = await rpc(shopMcpResourceUrl, token, "tools/call", {
      name: "update_cart",
      arguments: {
        locale: LOCALE,
        items: { add: [{ variantId: variant.id, quantity: 2 }] },
      },
    });
    const called = (await call.json()) as {
      result: { isError: boolean; content: [{ text: string }] };
    };
    expect(called.result.isError).toBe(false);
    expect(JSON.parse(called.result.content[0].text)).toMatchObject({
      lines: [{ variantId: variant.id, quantity: 2, addedBy: clientId }],
    });

    const shopper = treaty(cartRouter, {
      headers: {
        cookie,
        [PUBLIC_ORIGIN_HEADER]: new URL(shopMcpResourceUrl).origin,
      },
    });
    const { data } = await shopper
      .stores({ storeId: spiceWorldStoreId })
      .cart.get({
        query: { locale: LOCALE },
      });
    expect(data).toMatchObject({ lines: [{ addedBy: clientId }] });
  });

  test("lets an agent check out the cart, and leaves the payment to the customer", async () => {
    const [{ clientId, cookie, token }, variant] = await Promise.all([
      connectCustomer(),
      createTestVariant(testDb, { price: 800 }),
    ]);
    const call = async (name: string, args: Record<string, unknown>) => {
      const response = await rpc(shopMcpResourceUrl, token, "tools/call", {
        name,
        arguments: { locale: LOCALE, ...args },
      });
      const { result } = (await response.json()) as {
        result: { isError: boolean; content: [{ text: string }] };
      };
      return {
        isError: result.isError,
        body: JSON.parse(result.content[0].text),
      };
    };
    const fill = () =>
      call("update_cart", {
        items: { add: [{ variantId: variant.id, quantity: 1 }] },
      });
    const { body: legal } = await call("get_legal", {});
    const accepted = { termsId: legal.terms.id };
    expect(
      await call("checkout_cart", { delivery, ...accepted }),
    ).toMatchObject({
      isError: true,
      body: { code: "CART_EMPTY" },
    });
    expect((await fill()).isError).toBe(false);
    expect(await call("checkout_cart", accepted)).toMatchObject({
      isError: true,
      body: { code: "SHIPPING_ADDRESS_REQUIRED" },
    });
    expect(await call("checkout_cart", { delivery })).toMatchObject({
      isError: true,
      body: { code: "validation", property: "/termsId" },
    });
    expect(
      await call("checkout_cart", {
        delivery,
        termsId: Bun.randomUUIDv7(),
      }),
    ).toMatchObject({
      isError: true,
      body: { code: "TERMS_CHANGED", termsId: accepted.termsId },
    });

    const first = await call("checkout_cart", { delivery, ...accepted });
    expect(first).toMatchObject({
      isError: false,
      body: {
        checkoutUrl: expect.stringMatching(HTTPS_URL),
        order: {
          status: "PENDING",
          delivery,
          ...accepted,
          maxDays: 30,
          placedBy: clientId,
        },
      },
    });
    const session = await auth.api.getSession({ headers: { cookie } });
    expectDefined(session);
    const shop = new URL(shopMcpResourceUrl).origin;
    expect(stripe.create).toHaveBeenCalledWith(
      expect.objectContaining({
        customer_email: session.user.email,
        success_url: `${shop}/${LOCALE}/checkout/success?session_id={CHECKOUT_SESSION_ID}`,
        cancel_url: `${shop}/${LOCALE}/cart`,
        metadata: expect.objectContaining({ orderId: first.body.order.id }),
      }),
      expect.objectContaining({
        stripeAccount: `acct_test_${testDb.shopOrganizationId}`,
      }),
    );

    const again = await call("checkout_cart", accepted);
    expect(again).toMatchObject({
      isError: false,
      body: { order: { status: "PENDING", delivery } },
    });

    await offerRelay();
    expect(await call("get_cart", {})).toMatchObject({
      body: { relay: { amount: 390 } },
    });
    const found = await call("find_relay_points", { near });
    const [point] = found.body;
    expect(point).toMatchObject({ code: LOCKER, distance: 121 });
    const relayed = await call("checkout_cart", {
      ...accepted,
      delivery: {
        method: "RELAY",
        point: { network: point.network, code: point.code, near },
        recipient: {
          firstName: "Aïcha",
          lastName: "Benali",
          phone: "0612345678",
        },
      },
    });
    expect(relayed).toMatchObject({
      isError: false,
      body: {
        order: {
          status: "PENDING",
          delivery: { method: "RELAY", code: LOCKER },
          shippingAmount: 390,
        },
      },
    });
  });

  test("keeps the checkout from an agent that may only read", async () => {
    const { token } = await connectCustomer("shop:read");
    const refused = await rpc(shopMcpResourceUrl, token, "tools/call", {
      name: "checkout_cart",
      arguments: { locale: LOCALE, delivery },
    });
    expect(refused.status).toBe(403);
    expect(refused.headers.get("www-authenticate")).toContain(
      'error="insufficient_scope"',
    );
  });

  test("tells who sells in the shop, and its terms", async () => {
    const { token } = await connectCustomer("shop:read");
    const call = await rpc(shopMcpResourceUrl, token, "tools/call", {
      name: "get_legal",
      arguments: { locale: LOCALE },
    });
    const { result } = (await call.json()) as {
      result: { content: [{ text: string }] };
    };
    expect(JSON.parse(result.content[0].text)).toMatchObject({
      seller: { legalName: "Spice World (boutique de démonstration)" },
      terms: { id: termsId, version: 1 },
      privacy: { version: 1 },
    });
  });

  test("serves each shop its own languages, on its own domain", async () => {
    const { data: store, error } = await treaty(storeRouter, {
      headers: { cookie: await createSessionCookie(testDb) },
    }).stores.post({
      name: "English shop",
      currency: "EUR",
      prices: { shareWith: spiceWorldStoreId },
      handle: "english-shop",
      locales: [ENGLISH],
      defaultLocale: ENGLISH,
    });
    expect(error).toBeNull();
    expectDefined(store);
    await serveDomains(testDb, store.id, { add: [ENGLISH_SHOP_HOST] });
    const resource = shopMcpResource(ENGLISH_SHOP_HOST);
    const languagesOf = async (shop: string) => {
      const { token } = await connectCustomer("shop:read", "customer", shop);
      const call = await rpc(shop, token, "tools/call", {
        name: "get_shop",
        arguments: {},
      });
      const { result } = (await call.json()) as {
        result: { content: [{ text: string }] };
      };
      return JSON.parse(result.content[0].text).locales;
    };
    expect(await languagesOf(resource)).toEqual([
      { code: ENGLISH, isDefault: true },
    ]);
    expect(await languagesOf(shopMcpResourceUrl)).toEqual([
      { code: LOCALE, isDefault: true },
    ]);
  });

  test("introduces itself as the store it serves, its name quoted as data", async () => {
    const handle = `shop-${crypto.randomUUID().slice(0, 8)}`;
    const name = 'Le "Comptoir" des épices';
    const { data: store, error } = await treaty(storeRouter, {
      headers: { cookie: await createSessionCookie(testDb) },
    }).stores.post({
      name,
      currency: "EUR",
      prices: { shareWith: spiceWorldStoreId },
      handle,
      locales: [LOCALE],
      defaultLocale: LOCALE,
    });
    expect(error).toBeNull();
    expectDefined(store);
    const host = `${handle}.example.com`;
    await serveDomains(testDb, store.id, { add: [host] });
    const resource = shopMcpResource(host);
    const { token } = await connectCustomer("shop:read", "customer", resource);
    const discover = await rpc(resource, token, "server/discover");
    const { result } = (await discover.json()) as {
      result: { instructions: string };
    };
    expect(result.instructions).toStartWith(
      'You shop for the signed-in customer of the store named "Le \\"Comptoir\\" des épices".\n',
    );
  });

  test("binds the token to the shop resource only", async () => {
    const { token } = await connectCustomer();
    const admin = await rpc(mcpResourceUrl, token, "tools/list");
    expect(admin.status).toBe(401);
  });

  test("refuses a token issued by another shop", async () => {
    const { token } = await connectCustomer();
    const other = await rpc(otherShopMcpResourceUrl, token, "tools/list");
    expect(other.status).toBe(401);
  });

  test("keeps a token issued by the other shop to that shop", async () => {
    const { token } = await connectCustomer(
      "shop:read",
      "customer",
      otherShopMcpResourceUrl,
    );
    const own = await rpc(otherShopMcpResourceUrl, token, "tools/list");
    expect(own.status).toBe(200);
    const first = await rpc(shopMcpResourceUrl, token, "tools/list");
    expect(first.status).toBe(401);
  });

  test("accepts a DPoP proof made for the public shop URL behind the proxy", async () => {
    const keys = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign", "verify"],
    );
    const cookie = await createSessionCookie(testDb, "customer");
    const clientId = await registerClient();
    const { oauthQuery, verifier } = await authorize(cookie, clientId, {
      scope: "shop:read",
      resource: shopMcpResourceUrl,
    });
    const consented = await consent(cookie, oauthQuery, shopMcpResourceUrl);
    const { url } = (await consented.json()) as { url: string };
    const token = await exchange(clientId, url, verifier, shopMcpResourceUrl, {
      dpop: await dpopProof(
        keys,
        `${authIssuer(shopMcpResourceUrl)}/oauth2/token`,
      ),
    });
    const call = await rpc(
      "http://api.internal/shop/mcp",
      null,
      "tools/list",
      {},
      {
        [PUBLIC_ORIGIN_HEADER]: new URL(shopMcpResourceUrl).origin,
        authorization: `DPoP ${token}`,
        dpop: await dpopProof(keys, shopMcpResourceUrl, token),
      },
    );
    expect(call.status).toBe(200);
  });

  test("signs in and asks consent on the host the agent connects through", async () => {
    const clientId = await registerClient();
    const { pageUrl } = await authorize("", clientId, {
      scope: "shop:read",
      resource: otherShopMcpResourceUrl,
    });
    expect(pageUrl.origin).toBe(new URL(otherShopMcpResourceUrl).origin);
    expect(pageUrl.pathname).toBe("/oauth/signin");
    const cookie = await createSessionCookie(testDb, "customer");
    const { pageUrl: consentUrl } = await authorize(cookie, clientId, {
      scope: "shop:read",
      resource: otherShopMcpResourceUrl,
    });
    expect(consentUrl.origin).toBe(new URL(otherShopMcpResourceUrl).origin);
    expect(consentUrl.pathname).toBe("/oauth/consent");
  });

  test("serves no shop MCP on the back office host", async () => {
    const shopOnDashboard = new URL("/shop/mcp", mcpResourceUrl).href;
    const call = await rpc(shopOnDashboard, null, "tools/list");
    expect(call.status).toBe(404);
    const metadata = await app.handle(
      new Request(
        new URL(
          "/.well-known/oauth-protected-resource/shop/mcp",
          mcpResourceUrl,
        ).href,
      ),
    );
    expect(metadata.status).toBe(404);
  });

  test("delegates an admin as a customer on the shop server", async () => {
    const { token } = await connectCustomer("shop:read", "member");
    const call = await rpc(shopMcpResourceUrl, token, "tools/call", {
      name: "list_products",
      arguments: { locale: LOCALE, sortBy: "stock" },
    });
    const called = (await call.json()) as {
      result: { isError: boolean; content: [{ text: string }] };
    };
    expect(called.result.isError).toBe(true);
    expect(JSON.parse(called.result.content[0].text)).toMatchObject({
      status: 422,
    });
  });

  test("refuses a customer the admin resource at consent", async () => {
    const cookie = await createSessionCookie(testDb, "customer");
    const clientId = await registerClient();
    const { oauthQuery } = await authorize(cookie, clientId, {
      scope: "mcp:read",
      resource: mcpResourceUrl,
    });
    const response = await consent(cookie, oauthQuery, mcpResourceUrl);
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({
      code: "MCP_MEMBER_REQUIRED",
    });
  });

  test("ties a member's admin consent and token to the active organization", async () => {
    const { cookie, organizationId } = await createSession(testDb);
    const clientId = await registerClient();
    const { oauthQuery, verifier } = await authorize(cookie, clientId, {
      scope: "mcp:read",
      resource: mcpResourceUrl,
    });
    const consented = await consent(cookie, oauthQuery, mcpResourceUrl);
    expect(consented.status).toBe(200);
    const { url } = (await consented.json()) as { url: string };
    const token = await exchange(clientId, url, verifier, mcpResourceUrl);
    const [, payload] = token.split(".");
    expectDefined(payload);

    const [consents, tools] = await Promise.all([
      testDb.db
        .select({ referenceId: oauthConsentTable.referenceId })
        .from(oauthConsentTable)
        .where(eq(oauthConsentTable.clientId, clientId)),
      rpc(mcpResourceUrl, token, "tools/list"),
    ]);

    expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toEqual(
      expect.objectContaining({ org: organizationId }),
    );
    expect(consents).toEqual([{ referenceId: organizationId }]);
    expect(tools.status).toBe(200);
  });

  test("switches organization on the consent page without restarting the request", async () => {
    const [member, other] = await Promise.all([
      createSession(testDb),
      createSession(testDb, "member", { organization: "own" }),
    ]);
    const organizationId = String(other.organizationId);
    await auth.api.addMember({
      body: { userId: member.userId, organizationId, role: "member" },
    });
    const clientId = await registerClient();
    const { oauthQuery, verifier } = await authorize(member.cookie, clientId, {
      prompt: "consent",
      scope: "mcp:read offline_access",
      resource: mcpResourceUrl,
    });

    const switched = await auth.handler(
      new Request(`${authIssuer(mcpResourceUrl)}/organization/set-active`, {
        method: "POST",
        headers: {
          cookie: member.cookie,
          "content-type": "application/json",
          "cf-connecting-ip": newCallerAddress(),
          origin: new URL(mcpResourceUrl).origin,
        },
        body: JSON.stringify({ organizationId, oauth_query: oauthQuery }),
      }),
    );
    expect(switched.status).toBe(200);
    const organization = (await switched.json()) as object;
    expect(organization).toMatchObject({ id: organizationId });
    expect(organization).not.toHaveProperty("redirect");

    const cookie = switched.headers
      .getSetCookie()
      .map((one) => one.split(";")[0])
      .join("; ");
    const consented = await consent(cookie, oauthQuery, mcpResourceUrl);
    const { url } = (await consented.json()) as { url: string };
    const token = await exchange(clientId, url, verifier, mcpResourceUrl);
    const [, payload] = token.split(".");
    expectDefined(payload);
    expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toEqual(
      expect.objectContaining({ org: organizationId }),
    );
  });

  test("serves the shop to a grant that also holds admin scopes", async () => {
    const { cookie } = await createSession(testDb);
    const clientId = await registerClient();
    const { oauthQuery, verifier } = await authorize(cookie, clientId, {
      scope: "mcp:read shop:read",
      resource: shopMcpResourceUrl,
    });
    const consented = await consent(cookie, oauthQuery, shopMcpResourceUrl);
    const { url } = (await consented.json()) as { url: string };
    const token = await exchange(clientId, url, verifier, shopMcpResourceUrl);

    expect((await rpc(shopMcpResourceUrl, token, "tools/list")).status).toBe(
      200,
    );
  });

  test("sends a member without an active organization to pick one before consent", async () => {
    const [owner, colleague] = await Promise.all([
      createSession(testDb, "member", { organization: "own" }),
      createSession(testDb, "customer", { twoFactor: true }),
    ]);
    const organizationId = String(owner.organizationId);
    await auth.api.addMember({
      body: { userId: colleague.userId, organizationId, role: "member" },
    });
    const clientId = await registerClient();
    const { oauthQuery, pageUrl, verifier } = await authorize(
      colleague.cookie,
      clientId,
      { scope: "mcp:read", resource: mcpResourceUrl },
    );
    expect(pageUrl.pathname).toBe(OAUTH_PAGES.selectOrganization);

    const { headers } = await auth.api.setActiveOrganization({
      body: { organizationId },
      headers: { cookie: colleague.cookie },
      returnHeaders: true,
    });
    const cookie = headers
      .getSetCookie()
      .map((one) => one.split(";")[0])
      .join("; ");
    const resumed = await auth.handler(
      new Request(`${authIssuer(mcpResourceUrl)}/oauth2/continue`, {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: JSON.stringify({ postLogin: true, oauth_query: oauthQuery }),
      }),
    );
    const { url: consentPage } = (await resumed.json()) as { url: string };
    const consentUrl = new URL(consentPage, mcpResourceUrl);
    expect(consentUrl.pathname).toBe(OAUTH_PAGES.consent);

    const consented = await consent(
      cookie,
      consentUrl.search.slice(1),
      mcpResourceUrl,
    );
    const { url } = (await consented.json()) as { url: string };
    const token = await exchange(clientId, url, verifier, mcpResourceUrl);
    const [, payload] = token.split(".");
    expectDefined(payload);
    expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toEqual(
      expect.objectContaining({ org: organizationId }),
    );
  });

  test("a member who leaves takes their agents' access to the organization, not their shopping agent", async () => {
    const [owner, colleague] = await Promise.all([
      createSession(testDb, "member", { organization: "own" }),
      createSession(testDb, "customer", { twoFactor: true }),
    ]);
    const organizationId = String(owner.organizationId);
    await auth.api.addMember({
      body: { userId: colleague.userId, organizationId, role: "member" },
    });
    await auth.api.setActiveOrganization({
      body: { organizationId },
      headers: { cookie: colleague.cookie },
    });
    const agent = await connectAgent(
      colleague.cookie,
      "mcp:read offline_access",
      mcpResourceUrl,
    );
    const clientId = await registerClient();
    const { oauthQuery, verifier } = await authorize(
      colleague.cookie,
      clientId,
      { scope: "mcp:read", resource: mcpResourceUrl },
    );
    const { url: unused } = (await (
      await consent(colleague.cookie, oauthQuery, mcpResourceUrl)
    ).json()) as { url: string };
    await connectAgent(
      colleague.cookie,
      "shop:read offline_access",
      shopMcpResourceUrl,
    );
    const shopClientId = await registerClient();
    const shopCode = await authorize(colleague.cookie, shopClientId, {
      scope: "shop:read",
      resource: shopMcpResourceUrl,
    });
    const { url: unusedShop } = (await (
      await consent(colleague.cookie, shopCode.oauthQuery, shopMcpResourceUrl)
    ).json()) as { url: string };
    const stored = async () => {
      const [consents, refreshTokens] = await Promise.all([
        testDb.db
          .select({ organization: oauthConsentTable.referenceId })
          .from(oauthConsentTable)
          .where(eq(oauthConsentTable.userId, colleague.userId)),
        testDb.db
          .select({ organization: oauthRefreshTokenTable.referenceId })
          .from(oauthRefreshTokenTable)
          .where(eq(oauthRefreshTokenTable.userId, colleague.userId)),
      ]);
      return {
        consents: consents
          .map(({ organization }) => organization ?? "")
          .toSorted(),
        refreshTokens: refreshTokens
          .map(({ organization }) => organization ?? "")
          .toSorted(),
      };
    };
    expect(await stored()).toEqual({
      consents: ["", "", organizationId, organizationId],
      refreshTokens: ["", organizationId],
    });
    expect((await rpc(mcpResourceUrl, agent, "tools/list")).status).toBe(200);

    await auth.api.leaveOrganization({
      body: { organizationId },
      headers: { cookie: colleague.cookie },
    });

    expect(await stored()).toEqual({
      consents: ["", ""],
      refreshTokens: [""],
    });
    expect((await rpc(mcpResourceUrl, agent, "tools/list")).status).not.toBe(
      200,
    );
    expect(
      await exchange(clientId, unused, verifier, mcpResourceUrl),
    ).toBeUndefined();
    expect(
      await exchange(
        shopClientId,
        unusedShop,
        shopCode.verifier,
        shopMcpResourceUrl,
      ),
    ).toBeDefined();
  });

  test("an account signed out, reset or blocked by Rechop loses every agent, for good", async () => {
    const admin = await createSession(testDb, "customer", {
      role: "admin",
      twoFactor: true,
    });
    const { platform } = treaty(platformRouter, {
      headers: { cookie: admin.cookie },
    });
    const reason = { reason: "Stolen laptop" };
    const cut = async (
      act: (id: string) => PromiseLike<{ error: unknown }>,
      restore: (id: string) => PromiseLike<unknown>,
    ) => {
      const { cookie, userId } = await createSession(testDb, "member");
      const agents = await Promise.all(
        (
          [
            ["mcp:read offline_access", mcpResourceUrl],
            ["shop:read offline_access", shopMcpResourceUrl],
          ] as const
        ).map(async ([scope, resource]) => ({
          resource,
          token: await connectAgent(cookie, scope, resource),
        })),
      );
      const answers = () =>
        Promise.all(
          agents.map(
            async ({ resource, token }) =>
              (await rpc(resource, token, "tools/list")).status,
          ),
        );
      const pending = await registerClient();
      const { oauthQuery, verifier } = await authorize(cookie, pending, {
        scope: "shop:read",
        resource: shopMcpResourceUrl,
      });
      const { url } = (await (
        await consent(cookie, oauthQuery, shopMcpResourceUrl)
      ).json()) as { url: string };
      expect(await answers()).toEqual([200, 200]);

      expect((await act(userId)).error).toBeNull();

      expect(await answers()).toEqual([403, 403]);
      expect(
        await exchange(pending, url, verifier, shopMcpResourceUrl),
      ).toBeUndefined();
      await restore(userId);
      expect(await answers()).toEqual([403, 403]);
      expect(
        await testDb.db.$count(
          oauthRefreshTokenTable,
          eq(oauthRefreshTokenTable.userId, userId),
        ),
      ).toBe(0);
    };

    await Promise.all([
      cut(
        (id) => platform.users({ id }).sessions.delete(),
        () => Promise.resolve(),
      ),
      cut(
        (id) => platform.users({ id })["two-factor"].delete(reason),
        (id) => enableTwoFactor(testDb, id),
      ),
      cut(
        (id) => platform.users({ id }).block.put(reason),
        (id) => platform.users({ id }).block.delete(),
      ),
    ]);
  });

  test("a member removed by Rechop loses the agents of that organization only", async () => {
    const [admin, owner, { cookie, userId }] = await Promise.all([
      createSession(testDb, "customer", { role: "admin", twoFactor: true }),
      createSession(testDb, "member", { organization: "own" }),
      createSession(testDb, "customer", { twoFactor: true }),
    ]);
    const organizationId = String(owner.organizationId);
    await auth.api.addMember({
      body: { userId, organizationId, role: "member" },
    });
    await auth.api.setActiveOrganization({
      body: { organizationId },
      headers: { cookie },
    });
    const agents = await Promise.all(
      (
        [
          ["mcp:read offline_access", mcpResourceUrl],
          ["shop:read offline_access", shopMcpResourceUrl],
        ] as const
      ).map(async ([scope, resource]) => ({
        resource,
        token: await connectAgent(cookie, scope, resource),
      })),
    );
    const answers = () =>
      Promise.all(
        agents.map(
          async ({ resource, token }) =>
            (await rpc(resource, token, "tools/list")).status,
        ),
      );
    expect(await answers()).toEqual([200, 200]);

    const { error } = await treaty(platformRouter, {
      headers: { cookie: admin.cookie },
    })
      .platform.merchants({ id: organizationId })
      .members({ userId })
      .delete({ reason: "Asked by the owner" });

    expect(error).toBeNull();
    expect(await answers()).toEqual([403, 200]);
  });

  test("asks a read-only agent to step up before changing the cart", async () => {
    const { token } = await connectCustomer("shop:read");
    const variant = await createTestVariant(testDb);
    const call = await rpc(shopMcpResourceUrl, token, "tools/call", {
      name: "update_cart",
      arguments: {
        locale: LOCALE,
        items: { add: [{ variantId: variant.id, quantity: 1 }] },
      },
    });
    expect(call.status).toBe(403);
    expect(call.headers.get("www-authenticate")).toContain("shop:write");
  });
});

const signIn = (email: string, oauthQuery: string, cookie = "") =>
  auth.handler(
    new Request(`${authIssuer(mcpResourceUrl)}/sign-in/email`, {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        "cf-connecting-ip": newCallerAddress(),
        origin: new URL(mcpResourceUrl).origin,
      },
      body: JSON.stringify({
        email,
        password: "password",
        oauth_query: oauthQuery,
      }),
    }),
  );

describe.concurrent("an agent's request in the sign-in pages", () => {
  test("resumes the agent once a browser without a session signs in", async () => {
    const { email } = await createSession(testDb, "member", {
      twoFactor: false,
    });
    const { oauthQuery, pageUrl } = await authorize(
      "",
      await registerClient(),
      {
        scope: "mcp:read",
        resource: mcpResourceUrl,
      },
    );
    expect(pageUrl.pathname).toBe(OAUTH_PAGES.signin);

    const signedIn = await signIn(email, oauthQuery);
    expect(signedIn.status).toBe(200);
    const { url } = (await signedIn.json()) as { url: string };
    expect(new URL(url, mcpResourceUrl).pathname).toBe(OAUTH_PAGES.consent);
  });

  test("leaves a signed-in browser where it is when it confirms its password", async () => {
    const { cookie, email } = await createSession(testDb, "member", {
      twoFactor: false,
    });
    const { oauthQuery } = await authorize(cookie, await registerClient(), {
      prompt: "consent",
      scope: "mcp:read",
      resource: mcpResourceUrl,
    });

    const confirmed = await signIn(email, oauthQuery, cookie);
    expect(confirmed.status).toBe(200);
    expect(await confirmed.json()).toMatchObject({
      redirect: false,
      user: { email },
    });
  });

  test("asks a signed-in browser to sign in again, then brings it to consent", async () => {
    const { cookie, email } = await createSession(testDb, "member", {
      twoFactor: false,
    });
    const { oauthQuery, pageUrl } = await authorize(
      cookie,
      await registerClient(),
      { prompt: "login", scope: "mcp:read", resource: mcpResourceUrl },
    );
    expect(pageUrl.pathname).toBe(OAUTH_PAGES.signin);

    const signedIn = await signIn(email, oauthQuery, cookie);
    expect(signedIn.status).toBe(200);
    const { url } = (await signedIn.json()) as { url: string };
    expect(new URL(url, mcpResourceUrl).pathname).toBe(OAUTH_PAGES.consent);
  });

  test("takes a merchant without a store to consent once it is open, never past it", async () => {
    const { cookie, userId } = await createSession(testDb, "customer");
    const clientId = await registerClient();
    const { oauthQuery, pageUrl, verifier } = await authorize(
      cookie,
      clientId,
      { scope: "mcp:read", resource: mcpResourceUrl },
    );
    expect(pageUrl.pathname).toBe(OAUTH_PAGES.selectOrganization);

    const { data: opened, error } = await treaty(organizationRouter, {
      headers: { cookie },
    }).organization.post({
      name: "Fromagerie Camille",
      handle: `fromagerie-${randomLowerString(10)}`,
      currency: "EUR",
      locale: LOCALE,
    });
    expect(error).toBeNull();
    expectDefined(opened);
    const switched = await auth.handler(
      new Request(`${authIssuer(mcpResourceUrl)}/organization/set-active`, {
        method: "POST",
        headers: {
          cookie,
          "content-type": "application/json",
          "cf-connecting-ip": newCallerAddress(),
          origin: new URL(mcpResourceUrl).origin,
        },
        body: JSON.stringify({
          organizationId: opened.organizationId,
          oauth_query: oauthQuery,
        }),
      }),
    );
    expect(switched.status).toBe(200);
    expect((await switched.json()) as object).not.toHaveProperty("url");
    const active = switched.headers
      .getSetCookie()
      .map((one) => one.split(";")[0])
      .join("; ");

    const resumed = await auth.handler(
      new Request(`${authIssuer(mcpResourceUrl)}/oauth2/continue`, {
        method: "POST",
        headers: { cookie: active, "content-type": "application/json" },
        body: JSON.stringify({ postLogin: true, oauth_query: oauthQuery }),
      }),
    );
    const { url: consentPage } = (await resumed.json()) as { url: string };
    const consentUrl = new URL(consentPage, mcpResourceUrl);
    expect(consentUrl.pathname).toBe(OAUTH_PAGES.consent);
    expect(consentUrl.searchParams.has("code")).toBe(false);

    const unprotected = await consent(
      active,
      consentUrl.search.slice(1),
      mcpResourceUrl,
    );
    expect(unprotected.status).toBe(403);

    await enableTwoFactor(testDb, userId);
    const consented = await consent(
      active,
      consentUrl.search.slice(1),
      mcpResourceUrl,
    );
    const { url } = (await consented.json()) as { url: string };
    const token = await exchange(clientId, url, verifier, mcpResourceUrl);
    const [, payload] = token.split(".");
    expectDefined(payload);
    expect(JSON.parse(Buffer.from(payload, "base64url").toString())).toEqual(
      expect.objectContaining({ org: opened.organizationId }),
    );
  });
});

describe("an agent's request that expired", () => {
  afterEach(() => {
    setSystemTime();
  });

  test.serial(
    "lets the merchant sign in, and the agent ask again",
    async () => {
      const { email } = await createSession(testDb, "member", {
        twoFactor: false,
      });
      const clientId = await registerClient();
      const { oauthQuery } = await authorize("", clientId, {
        scope: "mcp:read",
        resource: mcpResourceUrl,
      });
      setSystemTime(new Date(Date.now() + 11 * 60_000));

      const signedIn = await signIn(email, oauthQuery);
      expect(signedIn.status).toBe(200);
      expect(await signedIn.json()).toMatchObject({
        redirect: false,
        user: { email },
      });
      const cookie = signedIn.headers
        .getSetCookie()
        .map((one) => one.split(";")[0])
        .join("; ");
      const resumed = await auth.handler(
        new Request(`${authIssuer(mcpResourceUrl)}/oauth2/continue`, {
          method: "POST",
          headers: { cookie, "content-type": "application/json" },
          body: JSON.stringify({ postLogin: true, oauth_query: oauthQuery }),
        }),
      );
      expect(resumed.status).not.toBe(200);

      const { pageUrl } = await authorize(cookie, clientId, {
        scope: "mcp:read",
        resource: mcpResourceUrl,
      });
      expect(pageUrl.pathname).toBe(OAUTH_PAGES.consent);
    },
  );

  test.serial("lets a merchant come back from Google, without it", async () => {
    const { oauthQuery } = await authorize("", await registerClient(), {
      scope: "mcp:read",
      resource: mcpResourceUrl,
    });
    setSystemTime(new Date(Date.now() + 11 * 60_000));
    const welcome = `${new URL(mcpResourceUrl).origin}/welcome?${oauthQuery}`;
    const browser = browserOn(undefined);

    const { landed } = await comeBackFromGoogle(browser, {
      callbackURL: welcome,
      email: `${crypto.randomUUID()}@example.com`,
      oauthQuery,
    });

    expect(landed).toBe(welcome);
    expect(browser.cookie()).toContain("session_token");
  });
});
