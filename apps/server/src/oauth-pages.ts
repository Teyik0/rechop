import { Elysia } from "elysia";

export const OAUTH_PAGES = {
  signin: "/oauth/signin",
  consent: "/oauth/consent",
} as const;

export const oauthPages = (pages: { signin: string; consent: string }) =>
  new Elysia({ normalize: false, name: "oauth-pages", seed: pages })
    .get(OAUTH_PAGES.signin, ({ request, redirect }) =>
      redirect(`${pages.signin}${new URL(request.url).search}`),
    )
    .get(OAUTH_PAGES.consent, ({ request, redirect }) =>
      redirect(`${pages.consent}${new URL(request.url).search}`),
    );
