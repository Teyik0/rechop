import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { apiUrl, env } from "@rechop/server/lib/env";
import {
  openApiConfig,
  openApiLogin,
} from "@rechop/server/plugins/openapi.plugin";
import { Elysia } from "elysia";

import { testDb } from "./setup";
import { createSessionCookie } from "./utils/helper";

const docs = new Elysia().use(openApiConfig).use(openApiLogin);
const { openapi } = treaty(docs);

describe.concurrent("OpenAPI", () => {
  test("sends Scalar and its login to the public API, behind the dashboard proxy", async () => {
    // The plugin adds /openapi/json untyped: Eden cannot reach it.
    const response = await docs.handle(
      new Request("http://localhost/openapi/json"),
    );
    expect(response.status).toBe(200);
    expect(await response.json()).toMatchObject({
      servers: [{ url: apiUrl }],
      components: {
        securitySchemes: {
          google: {
            flows: {
              implicit: { authorizationUrl: `${apiUrl}/openapi/login` },
            },
          },
        },
      },
    });
    expect(apiUrl).toBe(`${new URL(env.DASHBOARD_URL).origin}/api`);
  });

  test("hands a signed-in caller back to the docs page under /api", async () => {
    const cookie = await createSessionCookie(testDb, "member");

    const { response } = await openapi.login.get({
      query: { state: "a b" },
      headers: { cookie },
    });

    expect(response.status).toBe(302);
    expect(response.headers.get("location")).toBe(
      `${apiUrl}/openapi#access_token=cookie&state=a%20b`,
    );
  });

  test("sends a visitor to Google, coming back to the login under /api", async () => {
    const { response } = await openapi.login.get({ query: { state: "s" } });

    expect(response.status).toBe(302);
    const google = new URL(response.headers.get("location") ?? "");
    expect(google.host).toBe("accounts.google.com");
    expect(google.searchParams.get("redirect_uri")).toBe(
      `${env.BETTER_AUTH_URL}/api/auth/callback/google`,
    );
    expect(
      response.headers
        .getSetCookie()
        .some((cookie) => cookie.includes("state=")),
    ).toBe(true);
  });
});
