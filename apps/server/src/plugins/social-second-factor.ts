import { OAUTH_PAGES } from "@rechop/server/oauth-pages";
import type { BetterAuthPlugin } from "better-auth";
import { createAuthMiddleware } from "better-auth/api";
import type { twoFactor } from "better-auth/plugins";

const TOKEN_SIGN_IN = "/sign-in/social";
const SOCIAL_SIGN_INS = new Set([
  TOKEN_SIGN_IN,
  "/callback/:id",
  "/callback/:id/oauth-proxy",
]);

const asksForCode = (returned: unknown) =>
  typeof returned === "object" &&
  returned !== null &&
  "twoFactorRedirect" in returned;

export const socialSecondFactor = ({
  hooks,
}: Pick<ReturnType<typeof twoFactor>, "hooks">) => {
  const matcher = ({ path }: { path?: string }) =>
    SOCIAL_SIGN_INS.has(path ?? "");
  return {
    id: "social-second-factor",
    hooks: {
      after: [
        ...hooks.after.map(({ handler }) => ({ matcher, handler })),
        {
          matcher,
          handler: createAuthMiddleware((ctx) => {
            if (
              ctx.path === TOKEN_SIGN_IN ||
              !asksForCode(ctx.context.returned)
            ) {
              return Promise.resolve();
            }
            const back = new URL(
              ctx.context.responseHeaders?.get("location") ?? "/",
              ctx.context.baseURL,
            );
            const page = new URL(OAUTH_PAGES.twoFactor, back);
            page.search = back.searchParams.has("sig")
              ? back.search
              : new URLSearchParams({
                  returnTo: `${back.pathname}${back.search}${back.hash}`,
                }).toString();
            return Promise.reject(ctx.redirect(page.href));
          }),
        },
      ],
    },
  } satisfies BetterAuthPlugin;
};
