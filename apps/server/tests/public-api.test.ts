import { describe, expect, test } from "bun:test";

import { api } from "@rechop/server/api";
import { env } from "@rechop/server/lib/env";
import { storePlugin } from "@rechop/server/modules/stores/plugin";
import { corsPlugin } from "@rechop/server/plugins/cors.plugin";
import { publicDocs } from "@rechop/server/plugins/public-docs.plugin";
import { Elysia, t } from "elysia";

import { spiceWorldStoreId, testDb } from "./setup";
import { createTestVariant, LOCALE } from "./utils/helper";

const SITE = "https://epices.example.com";
const STORE = `/stores/${spiceWorldStoreId}`;
const PUBLIC_ROUTES = [
  "DELETE /stores/{storeId}/account/google",
  "DELETE /stores/{storeId}/account/sessions/{id}",
  "GET /stores/{storeId}/account",
  "GET /stores/{storeId}/account/export",
  "GET /stores/{storeId}/account/sessions",
  "GET /stores/{storeId}/categories",
  "GET /stores/{storeId}/categories/count",
  "GET /stores/{storeId}/categories/{id}",
  "GET /stores/{storeId}/gallery",
  "GET /stores/{storeId}/legal",
  "GET /stores/{storeId}/locations",
  "GET /stores/{storeId}/orders",
  "GET /stores/{storeId}/products",
  "GET /stores/{storeId}/products/count",
  "GET /stores/{storeId}/products/slug/{slug}",
  "GET /stores/{storeId}/products/{id}",
  "GET /stores/{storeId}/products/{id}/picks/{optionId}",
  "GET /stores/{storeId}/profile",
  "PATCH /stores/{storeId}/account",
  "POST /stores/{storeId}/account/codes",
  "POST /stores/{storeId}/account/deletion",
  "POST /stores/{storeId}/account/google",
  "POST /stores/{storeId}/account/sessions",
  "POST /stores/{storeId}/addresses/read",
  "POST /stores/{storeId}/addresses/suggestions",
  "POST /stores/{storeId}/cart/quote",
  "POST /stores/{storeId}/checkout",
  "POST /stores/{storeId}/checkout/return",
  "POST /stores/{storeId}/withdrawals",
];
const WITH_TOKEN = [{ customerSession: [] }];

const app = new Elysia().use(corsPlugin).use(publicDocs(api)).use(api);

const call = (path: string, init: RequestInit = {}) =>
  app.handle(
    new Request(`http://localhost${path}`, {
      ...init,
      headers: {
        origin: SITE,
        "sec-fetch-site": "cross-site",
        ...init.headers,
      },
    }),
  );

const send = (path: string, body: unknown) =>
  call(path, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  });

const preflight = (path: string, method: string) =>
  call(path, {
    method: "OPTIONS",
    headers: { "access-control-request-method": method },
  });

const policy = ({ headers, status }: Response) => ({
  status,
  origin: headers.get("access-control-allow-origin"),
  credentials: headers.get("access-control-allow-credentials"),
  cache: headers.get("cache-control"),
});

interface Operation {
  operationId: string;
  parameters: { in: string; name: string; required: boolean }[];
  requestBody?: { content: Record<string, unknown> };
  responses: Record<string, { content?: Record<string, unknown> }>;
  security?: Record<string, string[]>[];
}

interface PublicDocument {
  components: { securitySchemes: Record<string, unknown> };
  paths: Record<string, Record<string, Operation>>;
  servers: { url: string }[];
}

const operationsOf = ({ paths }: PublicDocument) =>
  Object.entries(paths).flatMap(([path, methods]) =>
    Object.entries(methods).map(
      ([method, operation]) =>
        [`${method.toUpperCase()} ${path}`, operation] as [string, Operation],
    ),
  );

describe.concurrent("The public API of a store", () => {
  test("lets any site read the catalog, kept a minute, and price a cart, never kept", async () => {
    const variant = await createTestVariant(testDb, { price: 1200 });
    const reads = await Promise.all(
      [
        `${STORE}/profile`,
        `${STORE}/legal?locale=${LOCALE}`,
        `${STORE}/locations`,
        `${STORE}/gallery?locale=${LOCALE}`,
        `${STORE}/products?locale=${LOCALE}`,
        `${STORE}/products/${variant.productId}?locale=${LOCALE}`,
        `${STORE}/products/count`,
        `${STORE}/categories?locale=${LOCALE}`,
      ].map((path) => call(path)),
    );
    expect(reads.map(policy)).toEqual(
      reads.map(() => ({
        status: 200,
        origin: "*",
        credentials: null,
        cache: "public, max-age=60",
      })),
    );

    const quote = await send(`${STORE}/cart/quote?locale=${LOCALE}`, {
      items: [{ variantId: variant.id, quantity: 2 }],
    });
    expect(policy(quote)).toEqual({
      status: 200,
      origin: "*",
      credentials: null,
      cache: "private, no-store",
    });
    expect(await quote.json()).toMatchObject({
      currency: "EUR",
      subtotalAmount: 2400,
    });
  });

  test("takes every order and form a browser sends from another site", async () => {
    const page = "http://localhost:5173/";
    const quantity = 1;
    const items = [{ quantity, variantId: Bun.randomUUIDv7() }];
    const typed = { id: Bun.randomUUIDv7(), value: "123456" };
    const sent: Record<string, unknown> = {
      "account/codes": { email: "guest@example.com" },
      "account/deletion": { code: typed },
      "account/google": { challenge: "a".repeat(43) },
      "account/sessions": { email: "guest@example.com", code: typed },
      "addresses/read": {
        placeId: "lyon-12",
        language: "fr",
        session: Bun.randomUUIDv7(),
      },
      "addresses/suggestions": {
        input: "12 rue",
        country: "FR",
        language: "fr",
        session: Bun.randomUUIDv7(),
      },
      "cart/quote": { items },
      checkout: {
        returnUrl: page,
        cancelUrl: page,
        withdrawalUrl: page,
        termsId: Bun.randomUUIDv7(),
        guest: { email: "guest@example.com", name: "Camille", items },
      },
      "checkout/return": { sessionId: "cs_test_unknown" },
      withdrawals: {
        email: "guest@example.com",
        name: "Camille",
        orderNumber: 1,
      },
    };
    expect(
      Object.keys(sent).map((path) => `POST /stores/{storeId}/${path}`),
    ).toEqual(PUBLIC_ROUTES.filter((route) => route.startsWith("POST")));
    const answers = await Promise.all(
      Object.entries(sent).map(async ([path, body]) => {
        const response = await send(`${STORE}/${path}?locale=${LOCALE}`, body);
        const { code = null } = (await response.json()) as { code?: string };
        return code;
      }),
    );
    expect(answers).toEqual([
      "ORIGIN_NOT_ALLOWED",
      "SESSION_REQUIRED",
      "ORIGIN_NOT_ALLOWED",
      "ORIGIN_NOT_ALLOWED",
      "SESSION_REQUIRED",
      "SESSION_REQUIRED",
      null,
      "SHIPPING_ADDRESS_REQUIRED",
      "ORDER_NOT_FOUND",
      "WITHDRAWAL_ORDER_NOT_FOUND",
    ]);
  });

  test("lets a site read why it is refused, without keeping the refusal", async () => {
    const refusals = await Promise.all([
      call(`/stores/${Bun.randomUUIDv7()}/profile`),
      call(`${STORE}/products/${Bun.randomUUIDv7()}?locale=${LOCALE}`),
      call(`${STORE}/products?locale=xx`),
      send(`${STORE}/cart/quote?locale=${LOCALE}`, { items: [] }),
      send(`${STORE}/withdrawals?locale=${LOCALE}`, {}),
    ]);
    expect(refusals.map(policy)).toEqual(
      [404, 404, 422, 422, 422].map((status) => ({
        status,
        origin: "*",
        credentials: null,
        cache: null,
      })),
    );
  });

  test("tells a site what it sent wrong before any route reads it", async () => {
    const quote = `${STORE}/cart/quote?locale=${LOCALE}`;
    const refusals = await Promise.all([
      call(quote, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{",
      }),
      call(quote, { method: "POST", body: "items" }),
      call(`${STORE}/nothing-here`),
    ]);
    for (const refusal of refusals) {
      expect(refusal.ok).toBe(false);
      expect(policy(refusal)).toMatchObject({
        origin: "*",
        credentials: null,
        cache: null,
      });
    }
  });

  test("never keeps an answer that fails its own schema", async () => {
    const broken = new Elysia({ normalize: false })
      .use(storePlugin)
      .get(
        "/stores/:storeId/broken",
        { anySite: true, response: { 200: t.Integer() } },
        () => "broken" as unknown as number,
      );
    const response = await broken.handle(
      new Request(`http://localhost${STORE}/broken`),
    );
    expect(policy(response)).toMatchObject({ status: 500, cache: null });
  });

  test("allows no credential from another site, nor the routes of the team", async () => {
    const [open, admin, team, cart, orders] = await Promise.all([
      preflight(`${STORE}/cart/quote`, "POST"),
      preflight(STORE, "PATCH"),
      call(STORE),
      call(`${STORE}/cart?locale=${LOCALE}`),
      call("/orders"),
    ]);
    expect(policy(open)).toMatchObject({
      status: 204,
      origin: "*",
      credentials: null,
    });
    expect(open.headers.get("access-control-allow-methods")).toBe(
      "GET, POST, PATCH, DELETE",
    );
    expect(open.headers.get("access-control-allow-headers")).toBe(
      "Content-Type, Authorization",
    );
    expect(admin.headers.get("access-control-allow-origin")).toBeNull();
    for (const closed of [team, orders]) {
      expect(policy(closed)).toMatchObject({ status: 401, origin: null });
    }
    expect(policy(cart)).toMatchObject({
      status: 401,
      origin: "*",
      credentials: null,
    });
  });

  test("keeps the platform's own CORS, with cookies, on the routes of the team", async () => {
    const dashboard = new URL(env.DASHBOARD_URL).origin;
    const response = await call(STORE, { headers: { origin: dashboard } });
    expect(policy(response)).toMatchObject({
      origin: dashboard,
      credentials: "true",
    });
  });

  test("describes the public routes and nothing else", async () => {
    const response = await call("/openapi/public");
    expect(policy(response)).toMatchObject({ status: 200, origin: "*" });
    const document = (await response.json()) as PublicDocument;
    const operations = new Map(operationsOf(document));
    expect([...operations.keys()].toSorted()).toEqual(PUBLIC_ROUTES);
    expect(document.servers).toEqual([{ url: `http://localhost:${env.PORT}` }]);

    for (const { operationId, parameters, responses } of operations.values()) {
      const names = parameters.map(({ in: place, name }) => `${place} ${name}`);
      expect(names).toEqual([...new Set(names)]);
      expect(operationId).toBeString();
      expect(parameters).toContainEqual(
        expect.objectContaining({ name: "storeId", in: "path" }),
      );
      expect(Object.values(responses).every(({ content }) => content)).toBe(
        true,
      );
    }
    expect(
      JSON.stringify(operations.get("GET /stores/{storeId}/products")),
    ).toContain('"createdAt":{"type":"string","format":"date-time"}');
    const quote = operations.get("POST /stores/{storeId}/cart/quote");
    expect(
      quote?.parameters.map(({ name, required }) => [name, required]),
    ).toEqual(
      expect.arrayContaining([
        ["storeId", true],
        ["locale", true],
        ["country", false],
        ["delivery", false],
        ["locationId", false],
      ]),
    );
    expect(Object.keys(quote?.requestBody?.content ?? {})).toEqual([
      "application/json",
    ]);
  });

  test("says which routes take the token of a customer, and which need it", async () => {
    const response = await call("/openapi/public");
    const document = (await response.json()) as PublicDocument;
    const operations = new Map(operationsOf(document));
    expect(document.components.securitySchemes).toEqual({
      customerSession: expect.objectContaining({
        type: "http",
        scheme: "bearer",
      }),
    });
    const security = (route: string) => operations.get(route)?.security;
    expect(
      [...operations]
        .filter(([, operation]) => operation.security)
        .map(([route]) => route)
        .toSorted(),
    ).toEqual([
      "DELETE /stores/{storeId}/account/google",
      "DELETE /stores/{storeId}/account/sessions/{id}",
      "GET /stores/{storeId}/account",
      "GET /stores/{storeId}/account/export",
      "GET /stores/{storeId}/account/sessions",
      "GET /stores/{storeId}/orders",
      "PATCH /stores/{storeId}/account",
      "POST /stores/{storeId}/account/deletion",
      "POST /stores/{storeId}/addresses/read",
      "POST /stores/{storeId}/addresses/suggestions",
      "POST /stores/{storeId}/cart/quote",
      "POST /stores/{storeId}/checkout",
    ]);
    for (const route of ["account", "orders"]) {
      expect(security(`GET /stores/{storeId}/${route}`)).toEqual(WITH_TOKEN);
    }
    for (const route of ["cart/quote", "checkout"]) {
      expect(security(`POST /stores/{storeId}/${route}`)).toEqual([
        {},
        ...WITH_TOKEN,
      ]);
    }
    expect(JSON.stringify(document)).not.toContain("passwordHash");
  });

  test("opens the account routes to any site without a cookie, and never keeps their answers", async () => {
    const account = `${STORE}/account`;
    const [allowed, anonymous, entry] = await Promise.all([
      call(account, {
        method: "OPTIONS",
        headers: {
          "access-control-request-method": "PATCH",
          "access-control-request-headers": "authorization, content-type",
        },
      }),
      call(account),
      send(`${account}/sessions`, {
        email: "nobody@example.com",
        password: "not the password",
      }),
    ]);
    expect(policy(allowed)).toMatchObject({
      status: 204,
      origin: "*",
      credentials: null,
    });
    expect(policy(anonymous)).toEqual({
      status: 401,
      origin: "*",
      credentials: null,
      cache: "private, no-store",
    });
    expect(policy(entry)).toEqual({
      status: 403,
      origin: "*",
      credentials: null,
      cache: "private, no-store",
    });
  });
});
