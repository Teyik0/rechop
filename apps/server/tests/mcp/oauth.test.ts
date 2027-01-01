import { afterEach, describe, expect, setSystemTime, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { authIssuer, mcpResourceUrl } from "@rechop/server/lib/env";
import { cartRouter } from "@rechop/server/modules/carts";
import { legalRouter } from "@rechop/server/modules/legal";
import { localeRouter } from "@rechop/server/modules/locales";
import { aiRouter } from "@rechop/server/modules/mcp";
import { ordersRouter } from "@rechop/server/modules/orders";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { RECHOP_TERMS_VERSION } from "@rechop/server/modules/organizations/constants";
import { platformRouter } from "@rechop/server/modules/platform";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import { OAUTH_PAGES } from "@rechop/server/oauth-pages";
import { auth } from "@rechop/server/plugins/auth.plugin";
import { eq } from "drizzle-orm";
import { Elysia } from "elysia";

import {
  oauthClientResourceTable,
  oauthClientTable,
  oauthConsentTable,
  oauthRefreshTokenTable,
  oauthResourceTable,
} from "../../drizzle/schema";
import { testDb } from "../setup";
import { browserOn, comeBackFromGoogle } from "../utils/browser";
import {
  createSession,
  createSessionCookie,
  enableTwoFactor,
  expectDefined,
  LOCALE,
  randomLowerString,
} from "../utils/helper";

const app = aiRouter(
  new Elysia()
    .use(localeRouter)
    .use(productsRouter)
    .use(storeRouter)
    .use(ordersRouter)
    .use(cartRouter)
    .use(legalRouter),
);

await auth.api.signJWT({ body: { payload: { sub: "jwks" } } });

const REDIRECT_URI = "http://localhost/cb";

const base64url = (bytes: ArrayBuffer) =>
  Buffer.from(bytes).toString("base64url");

const registerClient = async () => {
  await auth.handler(new Request(`${authIssuer(mcpResourceUrl)}/ok`));
  const resources = await testDb.db
    .select({ identifier: oauthResourceTable.identifier })
    .from(oauthResourceTable)
    .where(eq(oauthResourceTable.identifier, mcpResourceUrl));
  expect(resources).toHaveLength(1);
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
    [mcpResourceUrl].map((resourceId) => ({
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

describe.concurrent("merchant MCP sign-in", () => {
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

  test("accepts a DPoP proof made for the public URL behind the proxy", async () => {
    const keys = await crypto.subtle.generateKey(
      { name: "ECDSA", namedCurve: "P-256" },
      false,
      ["sign", "verify"],
    );
    const { cookie } = await createSession(testDb);
    const clientId = await registerClient();
    const { oauthQuery, verifier } = await authorize(cookie, clientId, {
      scope: "mcp:read",
      resource: mcpResourceUrl,
    });
    const consented = await consent(cookie, oauthQuery, mcpResourceUrl);
    const { url } = (await consented.json()) as { url: string };
    const token = await exchange(clientId, url, verifier, mcpResourceUrl, {
      dpop: await dpopProof(keys, `${authIssuer(mcpResourceUrl)}/oauth2/token`),
    });
    const call = await rpc(
      "http://api.internal/mcp",
      null,
      "tools/list",
      {},
      {
        [PUBLIC_ORIGIN_HEADER]: new URL(mcpResourceUrl).origin,
        authorization: `DPoP ${token}`,
        dpop: await dpopProof(keys, mcpResourceUrl, token),
      },
    );
    expect(call.status).toBe(200);
  });

  test("refuses the shop scopes, gone with the shop's sign-in", async () => {
    const { cookie } = await createSession(testDb);
    const { pageUrl } = await authorize(cookie, await registerClient(), {
      scope: "mcp:read shop:read",
      resource: mcpResourceUrl,
    });
    expect(pageUrl.searchParams.get("error")).toBe("invalid_scope");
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

  test("a member who leaves takes their agents' access to the organization", async () => {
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
      consents: [organizationId, organizationId],
      refreshTokens: [organizationId],
    });
    expect((await rpc(mcpResourceUrl, agent, "tools/list")).status).toBe(200);

    await auth.api.leaveOrganization({
      body: { organizationId },
      headers: { cookie: colleague.cookie },
    });

    expect(await stored()).toEqual({ consents: [], refreshTokens: [] });
    expect((await rpc(mcpResourceUrl, agent, "tools/list")).status).not.toBe(
      200,
    );
    expect(
      await exchange(clientId, unused, verifier, mcpResourceUrl),
    ).toBeUndefined();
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
      const token = await connectAgent(
        cookie,
        "mcp:read offline_access",
        mcpResourceUrl,
      );
      const answer = async () =>
        (await rpc(mcpResourceUrl, token, "tools/list")).status;
      const pending = await registerClient();
      const { oauthQuery, verifier } = await authorize(cookie, pending, {
        scope: "mcp:read",
        resource: mcpResourceUrl,
      });
      const { url } = (await (
        await consent(cookie, oauthQuery, mcpResourceUrl)
      ).json()) as { url: string };
      expect(await answer()).toBe(200);

      expect((await act(userId)).error).toBeNull();

      expect(await answer()).toBe(403);
      expect(
        await exchange(pending, url, verifier, mcpResourceUrl),
      ).toBeUndefined();
      await restore(userId);
      expect(await answer()).toBe(403);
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

  test("a member removed by Rechop loses the agents of that organization", async () => {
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
    const token = await connectAgent(
      cookie,
      "mcp:read offline_access",
      mcpResourceUrl,
    );
    const answer = async () =>
      (await rpc(mcpResourceUrl, token, "tools/list")).status;
    expect(await answer()).toBe(200);

    const { error } = await treaty(platformRouter, {
      headers: { cookie: admin.cookie },
    })
      .platform.merchants({ id: organizationId })
      .members({ userId })
      .delete({ reason: "Asked by the owner" });

    expect(error).toBeNull();
    expect(await answer()).toBe(403);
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
      terms: RECHOP_TERMS_VERSION,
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
