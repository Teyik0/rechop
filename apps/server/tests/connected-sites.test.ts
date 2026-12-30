import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { api } from "@rechop/server/api";
import { apiUrl, authIssuer, env } from "@rechop/server/lib/env";
import { accountRouter } from "@rechop/server/modules/account";
import { categoryRouter } from "@rechop/server/modules/categories";
import { ordersRouter } from "@rechop/server/modules/orders";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import { auth } from "@rechop/server/plugins/auth.plugin";
import { eq } from "drizzle-orm";

import {
  oauthClientTable,
  oauthConsentTable,
  storeSiteTable,
} from "../drizzle/schema";
import { testDb } from "./setup";
import { proveSite } from "./utils/guests";
import {
  createSession,
  createShop,
  createTestCategory,
  expectDefined,
  file,
  LOCALE,
  mockUtapi,
  named,
  ownStock,
  randomLowerString,
  translated,
} from "./utils/helper";

await mockUtapi();
await auth.api.signJWT({ body: { payload: { sub: "jwks" } } });

const photo = `${import.meta.dir}/public/cumin.webp`;
const REDIRECT_URI = "http://localhost:3000/admin/callback";
const issuer = authIssuer(apiUrl);
const CLIENT_ID = /^rco_/u;
const CLIENT_SECRET = /^rca_/u;
const at = (version: number) => ({ headers: { "x-version": version } });

let caller = 0;
const newCallerAddress = () => {
  caller += 1;
  return `198.23.${Math.floor(caller / 250)}.${caller % 250}`;
};

const base64url = (bytes: ArrayBuffer) =>
  Buffer.from(bytes).toString("base64url");

const organizationAs = (cookie: string) =>
  treaty(organizationRouter, { headers: { cookie } }).organization;

const createOwner = async () => {
  const { cookie, organizationId, userId } = await createSession(
    testDb,
    "member",
    { organization: "own" },
  );
  expectDefined(organizationId);
  return { cookie, organizationId, userId };
};

const join = async (organizationId: string, role: "owner" | "member") => {
  const { cookie, userId } = await createSession(testDb, "customer", {
    twoFactor: true,
  });
  const member = await auth.api.addMember({
    body: { userId, organizationId, role },
  });
  await auth.api.setActiveOrganization({
    body: { organizationId },
    headers: new Headers({ cookie }),
  });
  return { cookie, userId, memberId: member.id };
};

type Scope = "catalog:read" | "catalog:write" | "gallery:write";

const connect = async (
  cookie: string,
  scopes: Scope[] = ["catalog:write", "gallery:write"],
  redirectUri = REDIRECT_URI,
) => {
  const { data, error } = await organizationAs(cookie)["connected-sites"].post({
    name: "Back-office",
    redirectUri,
    scopes,
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const authorizing = (
  cookie: string,
  clientId: string,
  scope: string,
  redirectUri = REDIRECT_URI,
  challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM",
) => {
  const url = new URL(`${issuer}/oauth2/authorize`);
  for (const [key, value] of Object.entries({
    response_type: "code",
    client_id: clientId,
    redirect_uri: redirectUri,
    scope,
    resource: apiUrl,
    state: "state",
    code_challenge: challenge,
    code_challenge_method: "S256",
  })) {
    url.searchParams.set(key, value);
  }
  return auth.handler(
    new Request(url.href, {
      headers: { cookie, "cf-connecting-ip": newCallerAddress() },
    }),
  );
};

const authorize = async (cookie: string, clientId: string, scope: string) => {
  const verifier = base64url(crypto.getRandomValues(new Uint8Array(32)).buffer);
  const challenge = base64url(
    await crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier)),
  );
  const redirect = await authorizing(
    cookie,
    clientId,
    scope,
    REDIRECT_URI,
    challenge,
  );
  const page = new URL(String(redirect.headers.get("location")), issuer);
  return { oauthQuery: page.search.slice(1), verifier };
};

const authPost = (path: string, body: object, cookie: string) =>
  auth.handler(
    new Request(`${issuer}${path}`, {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        origin: env.DASHBOARD_URL,
        "cf-connecting-ip": newCallerAddress(),
      },
      body: JSON.stringify(body),
    }),
  );

const consent = (cookie: string, oauthQuery: string) =>
  auth.handler(
    new Request(`${issuer}/oauth2/consent`, {
      method: "POST",
      headers: {
        cookie,
        "content-type": "application/json",
        "cf-connecting-ip": newCallerAddress(),
      },
      body: JSON.stringify({ accept: true, oauth_query: oauthQuery }),
    }),
  );

const tokenRequest = (
  site: { clientId: string; clientSecret: string },
  body: Record<string, string>,
) =>
  auth.handler(
    new Request(`${issuer}/oauth2/token`, {
      method: "POST",
      headers: {
        authorization: `Basic ${btoa(`${site.clientId}:${site.clientSecret}`)}`,
        "content-type": "application/x-www-form-urlencoded",
        "cf-connecting-ip": newCallerAddress(),
      },
      body: new URLSearchParams({ resource: apiUrl, ...body }),
    }),
  );

interface Tokens {
  access_token: string;
  refresh_token: string;
  scope: string;
}

const signIn = async (
  cookie: string,
  site: { clientId: string; clientSecret: string },
  scope = "openid offline_access catalog:write gallery:write",
) => {
  const { oauthQuery, verifier } = await authorize(
    cookie,
    site.clientId,
    scope,
  );
  const consented = await consent(cookie, oauthQuery);
  expect(consented.status).toBe(200);
  const { url } = (await consented.json()) as { url: string };
  const code = new URL(url).searchParams.get("code");
  expectDefined(code);
  const response = await tokenRequest(site, {
    grant_type: "authorization_code",
    code,
    redirect_uri: REDIRECT_URI,
    code_verifier: verifier,
  });
  expect(response.status).toBe(200);
  return (await response.json()) as Tokens;
};

const bearer = (token: string) => ({
  headers: { authorization: `Bearer ${token}` },
});

const newDish = async (organizationId: string, storeId: string) => {
  const category = await createTestCategory({ testDb, organizationId });
  return {
    translations: translated(`dal ${randomLowerString(8)}`),
    status: "DRAFT" as const,
    categoryId: category.id,
    ...ownStock([
      {
        prices: [{ storeId, amount: 1290 }],
        inventory: { quantity: 5 },
        attributeValueIds: [],
      },
    ]),
  };
};

describe.concurrent("connected sites", () => {
  test("an owner connects a site that returns to localhost or to a proven site, never elsewhere", async () => {
    const owner = await createOwner();
    const shop = await createShop(owner.cookie);
    const { host } = await proveSite({
      organizationId: owner.organizationId,
      storeId: shop.id,
    });
    const sites = organizationAs(owner.cookie)["connected-sites"];

    const refused = await Promise.all(
      [
        "https://elsewhere.example.com/admin/callback",
        `http://${host}/admin/callback`,
        `https://${host}/admin/callback#token`,
        "https://user:pass@localhost/admin",
      ].map((redirectUri) =>
        sites.post({
          name: "Back-office",
          redirectUri,
          scopes: ["catalog:write"],
        }),
      ),
    );
    for (const { error } of refused) {
      expect(error?.value).toMatchObject({ code: "SITE_REDIRECT_NOT_ALLOWED" });
    }

    const proven = await connect(
      owner.cookie,
      ["catalog:write"],
      `https://${host}/admin/callback`,
    );
    const local = await connect(owner.cookie, ["gallery:write"]);
    expect(proven.clientId).toMatch(CLIENT_ID);
    expect(proven.clientSecret).toMatch(CLIENT_SECRET);

    const [stored] = await testDb.db
      .select()
      .from(oauthClientTable)
      .where(eq(oauthClientTable.id, proven.id));
    expect(stored).toMatchObject({
      referenceId: owner.organizationId,
      userId: null,
      scopes: ["openid", "offline_access", "catalog:read", "catalog:write"],
    });
    expect(stored?.clientSecret).not.toContain(proven.clientSecret);

    const { data } = await organizationAs(owner.cookie).team.get();
    expect(data?.connectedSites).toEqual([
      expect.objectContaining({
        id: local.id,
        redirectUri: REDIRECT_URI,
        scopes: ["gallery:write"],
        createdBy: { id: owner.userId, name: "member" },
        members: 0,
      }),
      expect.objectContaining({
        id: proven.id,
        redirectUri: `https://${host}/admin/callback`,
        scopes: ["catalog:read", "catalog:write"],
      }),
    ]);
  });

  test("only an owner connects a site, renews its secret or disconnects it, of its own organization", async () => {
    const owner = await createOwner();
    const other = await createOwner();
    const member = await join(owner.organizationId, "member");
    const site = await connect(owner.cookie);

    const asMember = organizationAs(member.cookie)["connected-sites"];
    const refused = await Promise.all([
      asMember.post({
        name: "Back-office",
        redirectUri: REDIRECT_URI,
        scopes: ["catalog:read"],
      }),
      asMember({ id: site.id }).secret.post(),
      asMember({ id: site.id }).delete(),
    ]);
    for (const { error } of refused) {
      expect(error?.value).toMatchObject({ code: "SITE_ROLE_REQUIRED" });
    }

    const foreign = organizationAs(other.cookie)["connected-sites"]({
      id: site.id,
    });
    expect((await foreign.secret.post()).error?.value).toMatchObject({
      code: "CONNECTED_SITE_NOT_FOUND",
    });
    expect((await foreign.delete()).error?.value).toMatchObject({
      code: "CONNECTED_SITE_NOT_FOUND",
    });
    const { error: blank } = await organizationAs(owner.cookie)[
      "connected-sites"
    ].post({
      name: "   ",
      redirectUri: REDIRECT_URI,
      scopes: ["catalog:read"],
    });
    expect(blank?.status).toBe(422);
    const { data: members } = await organizationAs(member.cookie).team.get();
    expect(members?.connectedSites.map(({ id }) => id)).toEqual([site.id]);
  });

  test("an organization connects ten sites at most, even all at once", async () => {
    const owner = await createOwner();
    const sites = organizationAs(owner.cookie)["connected-sites"];
    const results = await Promise.all(
      Array.from({ length: 11 }, () =>
        sites.post({
          name: "Back-office",
          redirectUri: REDIRECT_URI,
          scopes: ["catalog:read"],
        }),
      ),
    );
    expect(results.filter(({ error }) => error === null)).toHaveLength(10);
    expect(
      results.flatMap(({ error }) => (error ? [error.value] : [])),
    ).toMatchObject([{ code: "TOO_MANY_SITES" }]);
  });

  test("a site signs in only to a return address still proven, and asks for the catalog or the gallery", async () => {
    const owner = await createOwner();
    const shop = await createShop(owner.cookie);
    const { host } = await proveSite({
      organizationId: owner.organizationId,
      storeId: shop.id,
    });
    const redirectUri = `https://${host}/admin/callback`;
    const site = await connect(owner.cookie, ["catalog:write"], redirectUri);
    const scope = "openid offline_access catalog:write";
    expect(
      (await authorizing(owner.cookie, site.clientId, scope, redirectUri))
        .status,
    ).toBe(302);

    const identityOnly = await authorizing(
      owner.cookie,
      site.clientId,
      "openid offline_access",
      redirectUri,
    );
    expect(identityOnly.status).toBe(400);
    expect(await identityOnly.json()).toMatchObject({
      code: "SITE_SCOPE_REQUIRED",
    });

    await testDb.db.delete(storeSiteTable).where(eq(storeSiteTable.host, host));
    const released = await authorizing(
      owner.cookie,
      site.clientId,
      scope,
      redirectUri,
    );
    expect(released.status).toBe(400);
    expect(await released.json()).toMatchObject({
      code: "SITE_REDIRECT_NOT_ALLOWED",
    });
  });

  test("a member signed in through a site writes the catalog and the gallery for its organization, nothing else", async () => {
    const owner = await createOwner();
    const shop = await createShop(owner.cookie);
    const member = await join(owner.organizationId, "member");
    const site = await connect(owner.cookie);
    const tokens = await signIn(member.cookie, site);
    expect(tokens.scope.split(" ").sort()).toEqual([
      "catalog:write",
      "gallery:write",
      "offline_access",
      "openid",
    ]);
    const { products } = treaty(productsRouter, bearer(tokens.access_token));
    const { stores } = treaty(storeRouter, bearer(tokens.access_token));

    const { data: dish, error } = await products.post(
      await newDish(owner.organizationId, shop.id),
    );
    expect(error).toBeNull();
    expectDefined(dish);
    const [variant] = dish.variants;
    expectDefined(variant);
    const { data: priced, error: notPriced } = await products({
      id: dish.id,
    }).patch(
      {
        variants: {
          update: [
            {
              id: variant.id,
              prices: { update: [{ storeId: shop.id, amount: 1590 }] },
            },
          ],
        },
      },
      at(dish.version),
    );
    expect(notPriced).toBeNull();
    expect(priced?.variants[0]?.prices).toEqual({ [shop.id]: 1590 });

    const store = stores({ storeId: shop.id });
    const { data: current } = await store.get();
    expectDefined(current);
    const { data: hung, error: notHung } = await store.patch(
      {
        gallery: {
          create: [
            {
              file: file(photo),
              position: 0,
              translations: [{ locale: LOCALE, caption: "La salle" }],
            },
          ],
        },
      },
      at(current.version),
    );
    expect(notHung).toBeNull();
    expect(hung?.gallery).toHaveLength(1);

    const outside = await Promise.all([
      store.patch({ name: "Renamed" }, at(hung?.version ?? 0)),
      store.patch(
        { name: "Renamed", gallery: { delete: [hung?.gallery[0]?.id ?? ""] } },
        at(hung?.version ?? 0),
      ),
      treaty(ordersRouter, bearer(tokens.access_token)).orders.get({
        query: {},
      }),
      treaty(categoryRouter, bearer(tokens.access_token)).categories.post({
        translations: named(`desserts ${randomLowerString(8)}`),
        file: file(photo),
      }),
    ]);
    for (const { error: refused } of outside) {
      expect(refused?.status).toBe(403);
      expect(refused?.value).toMatchObject({ code: "INSUFFICIENT_SCOPE" });
    }

    const { data: kept } = await store.get();
    expect(kept?.name).toBe(shop.name);
    const [consented] = await testDb.db
      .select({ referenceId: oauthConsentTable.referenceId })
      .from(oauthConsentTable)
      .where(eq(oauthConsentTable.clientId, site.clientId));
    expect(consented?.referenceId).toBe(owner.organizationId);
  });

  test("a site that reads the catalog cannot write it", async () => {
    const owner = await createOwner();
    const shop = await createShop(owner.cookie);
    const site = await connect(owner.cookie, ["catalog:read"]);
    const tokens = await signIn(
      owner.cookie,
      site,
      "openid offline_access catalog:read",
    );
    const { products } = treaty(productsRouter, bearer(tokens.access_token));
    const { error: listed } = await products.get({ query: { locale: LOCALE } });
    expect(listed).toBeNull();
    const { error } = await products.post(
      await newDish(owner.organizationId, shop.id),
    );
    expect(error?.value).toMatchObject({ code: "INSUFFICIENT_SCOPE" });
    const { error: gallery } = await treaty(
      storeRouter,
      bearer(tokens.access_token),
    )
      .stores({ storeId: shop.id })
      .patch({ gallery: {} }, at(shop.version));
    expect(gallery?.value).toMatchObject({ code: "INSUFFICIENT_SCOPE" });
  });

  test("a site acts for its own organization only, at the consent and in the database", async () => {
    const owner = await createOwner();
    const other = await createOwner();
    const site = await connect(owner.cookie);
    const { oauthQuery } = await authorize(
      other.cookie,
      site.clientId,
      "openid offline_access catalog:write",
    );
    const refused = await consent(other.cookie, oauthQuery);
    expect(refused.status).toBe(403);
    expect(await refused.json()).toMatchObject({
      code: "SITE_OF_ANOTHER_ORGANIZATION",
    });

    const now = new Date();
    expect(
      testDb.db.insert(oauthConsentTable).values({
        id: crypto.randomUUID(),
        clientId: site.clientId,
        userId: other.userId,
        referenceId: other.organizationId,
        scopes: ["catalog:write"],
        createdAt: now,
        updatedAt: now,
      }),
    ).rejects.toThrow();
  });

  test("a disconnected site, a revoked consent or a member who left opens nothing, refresh included", async () => {
    const owner = await createOwner();
    const [stays, leaves, revokes] = await Promise.all([
      join(owner.organizationId, "member"),
      join(owner.organizationId, "member"),
      join(owner.organizationId, "member"),
    ]);
    const site = await connect(owner.cookie);
    const other = await connect(owner.cookie);
    const [kept, left, revoked, disconnected] = await Promise.all([
      signIn(stays.cookie, site),
      signIn(leaves.cookie, site),
      signIn(revokes.cookie, site),
      signIn(stays.cookie, other),
    ]);
    const listing = (token: string) =>
      treaty(productsRouter, bearer(token)).products.get({
        query: { locale: LOCALE },
      });
    const before = await Promise.all(
      [kept, left, revoked, disconnected].map(({ access_token: token }) =>
        listing(token),
      ),
    );
    for (const { error } of before) {
      expect(error).toBeNull();
    }

    const leaving = await authPost(
      "/organization/leave",
      { organizationId: owner.organizationId },
      leaves.cookie,
    );
    expect(leaving.status).toBe(200);
    const { error: notRevoked } = await treaty(accountRouter, {
      headers: { cookie: revokes.cookie },
    })
      .account.apps({ clientId: site.clientId })
      .delete();
    expect(notRevoked).toBeNull();
    const { error: notDisconnected } = await organizationAs(owner.cookie)
      ["connected-sites"]({ id: other.id })
      .delete();
    expect(notDisconnected).toBeNull();

    expect((await listing(kept.access_token)).error).toBeNull();
    const after = await Promise.all(
      [left, revoked, disconnected].map(({ access_token: token }) =>
        listing(token),
      ),
    );
    for (const { error } of after) {
      expect(error?.status).toBe(401);
    }
    const stale = await Promise.all(
      [left, revoked].map(({ refresh_token: token }) =>
        tokenRequest(site, {
          grant_type: "refresh_token",
          refresh_token: token,
        }),
      ),
    );
    for (const { status } of stale) {
      expect(status).not.toBe(200);
    }
    await signIn(revokes.cookie, site);
    expect((await listing(revoked.access_token)).error?.status).toBe(401);
    const renewed = await tokenRequest(site, {
      grant_type: "refresh_token",
      refresh_token: kept.refresh_token,
    });
    expect(renewed.status).toBe(200);
  });

  test("a consent changes only through the account, which revokes its tokens", async () => {
    const owner = await createOwner();
    const site = await connect(owner.cookie);
    await signIn(owner.cookie, site);
    const closed = await Promise.all(
      ["/oauth2/delete-consent", "/oauth2/update-consent"].map((path) =>
        authPost(path, { id: site.clientId, update: {} }, owner.cookie),
      ),
    );
    for (const { status } of closed) {
      expect(status).toBe(404);
    }
  });

  test("a new secret stops the old one and keeps the members connected", async () => {
    const owner = await createOwner();
    const site = await connect(owner.cookie);
    const tokens = await signIn(owner.cookie, site);
    const { data: renewed, error } = await organizationAs(owner.cookie)
      ["connected-sites"]({ id: site.id })
      .secret.post();
    expect(error).toBeNull();
    expectDefined(renewed);
    const refresh = (clientSecret: string) =>
      tokenRequest(
        { clientId: site.clientId, clientSecret },
        { grant_type: "refresh_token", refresh_token: tokens.refresh_token },
      );
    expect((await refresh(site.clientSecret)).status).toBe(401);
    expect((await refresh(renewed.clientSecret)).status).toBe(200);
  });

  test("a token of an agent that no organization connected opens no route", async () => {
    const owner = await createOwner();
    const clientId = crypto.randomUUID();
    await testDb.db.insert(oauthClientTable).values({
      id: clientId,
      clientId,
      name: "Agent",
      redirectUris: [REDIRECT_URI],
      tokenEndpointAuthMethod: "none",
      grantTypes: ["authorization_code", "refresh_token"],
      responseTypes: ["code"],
      requirePKCE: true,
    });
    const { oauthQuery, verifier } = await authorize(
      owner.cookie,
      clientId,
      "openid catalog:write",
    );
    const consented = await consent(owner.cookie, oauthQuery);
    expect(consented.status).toBe(200);
    const { url } = (await consented.json()) as { url: string };
    const code = new URL(url).searchParams.get("code");
    expectDefined(code);
    const response = await auth.handler(
      new Request(`${issuer}/oauth2/token`, {
        method: "POST",
        headers: {
          "content-type": "application/x-www-form-urlencoded",
          "cf-connecting-ip": newCallerAddress(),
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code,
          redirect_uri: REDIRECT_URI,
          client_id: clientId,
          code_verifier: verifier,
          resource: apiUrl,
        }),
      }),
    );
    const { access_token: token } = (await response.json()) as {
      access_token?: string;
    };
    expectDefined(token);
    const { error } = await treaty(productsRouter, bearer(token)).products.get({
      query: { locale: LOCALE },
    });
    expect(error?.status).toBe(401);
  });

  test("only the catalog and the gallery open to a connected site", () => {
    const open = api.routes
      .flatMap(({ hooks, method, path }) => {
        const detail = hooks.detail as
          { operationId?: string; "x-site-domains"?: string[] } | undefined;
        const domains = detail?.["x-site-domains"];
        return domains ? [`${method} ${path} ${domains.join(",")}`] : [];
      })
      .sort();
    expect(open).toEqual([
      "DELETE /products/:id catalog",
      "GET /categories/ catalog",
      "GET /categories/:id catalog",
      "GET /categories/count catalog",
      "GET /collections/ catalog",
      "GET /collections/:id catalog",
      "GET /locales/ catalog",
      "GET /products/ catalog",
      "GET /products/:id catalog",
      "GET /products/:id/picks/:optionId catalog",
      "GET /products/components catalog",
      "GET /products/count catalog",
      "GET /products/facets catalog",
      "GET /products/slug/:slug catalog",
      "GET /stores/ catalog,gallery",
      "GET /stores/:storeId catalog,gallery",
      "PATCH /products/:id catalog",
      "PATCH /products/bulk catalog",
      "PATCH /stores/:storeId gallery",
      "POST /products/ catalog",
    ]);
  });
});
