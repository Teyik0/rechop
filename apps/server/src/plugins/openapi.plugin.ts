import { openapi } from "@elysia/openapi";
import { apiUrl, env } from "@rechop/server/lib/env";
import { OAUTH_PAGES } from "@rechop/server/oauth-pages";
import { Elysia, t } from "elysia";

import { auth, betterAuthPlugin } from "./auth.plugin";

const { authCookies } = await auth.$context;

const OPENAPI_URL = `${apiUrl}/openapi`;

export const openApiConfig = openapi({
  documentation: {
    servers: [{ url: apiUrl }],
    components: {
      securitySchemes: {
        google: {
          type: "oauth2",
          flows: {
            implicit: {
              authorizationUrl: `${OPENAPI_URL}/login`,
              scopes: {},
            },
          },
        },
        cookie: {
          type: "apiKey",
          in: "cookie",
          name: authCookies.sessionToken.name,
        },
        apiKey: { type: "apiKey", in: "header", name: "x-api-key" },
      },
    },
  },
  scalar: { authentication: { preferredSecurityScheme: "google" } },
});

export const openApiLogin = new Elysia({ normalize: false })
  .use(betterAuthPlugin)
  .get(
    "/openapi/login",
    {
      access: "optional",
      detail: { hide: true },
      query: t.Object({ state: t.String() }, { additionalProperties: true }),
    },
    async ({ query, request: { headers }, redirect, set, user }) => {
      const state = encodeURIComponent(query.state);
      if (user) {
        return redirect(`${OPENAPI_URL}#access_token=cookie&state=${state}`);
      }
      const callbackURL = `${OPENAPI_URL}/login?state=${state}`;
      if (!env.GOOGLE_CLIENT_ID) {
        const signIn = new URL(OAUTH_PAGES.signin, env.DASHBOARD_URL);
        const { pathname, search } = new URL(callbackURL);
        signIn.searchParams.set("returnTo", `${pathname}${search}`);
        return redirect(signIn.href);
      }
      const { headers: authHeaders, response } = await auth.api.signInSocial({
        body: {
          provider: "google",
          callbackURL,
          errorCallbackURL: OPENAPI_URL,
        },
        headers,
        returnHeaders: true,
      });
      set.headers["set-cookie"] = authHeaders.getSetCookie();
      return redirect(response.url as string);
    },
  );
