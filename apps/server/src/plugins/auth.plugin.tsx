import { apiKey } from "@better-auth/api-key";
import { cimd } from "@better-auth/cimd";
import { fetchClientMetadataResource } from "@better-auth/cimd/node";
import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { i18n, locales } from "@better-auth/i18n";
import { mcp } from "@better-auth/mcp";
import { passkey } from "@better-auth/passkey";
import { stripe } from "@better-auth/stripe";
import ChangeEmailVerification from "@spice-world/emails/src/change-email-verification";
import MagicLink from "@spice-world/emails/src/magic-link";
import OneTimeCode from "@spice-world/emails/src/one-time-code";
import PasswordReset from "@spice-world/emails/src/password-reset";
import ResetPassword from "@spice-world/emails/src/reset-password";
import VerifyEmail from "@spice-world/emails/src/spiceworld-welcome";
import { PUBLIC_ORIGIN_HEADER } from "@spice-world/server/client";
import { db } from "@spice-world/server/lib/db";
import {
  env,
  MCP_SCOPES,
  mcpResourceUrl,
  origins,
  SHOP_SCOPES,
  shopMcpResourceUrls,
} from "@spice-world/server/lib/env";
import { fromProxy } from "@spice-world/server/lib/shopper-ip";
import { stripeClient } from "@spice-world/server/lib/stripe";
import { OAUTH_PAGES } from "@spice-world/server/oauth-pages";
import {
  APIError,
  createAuthMiddleware,
  getSessionFromCtx,
} from "better-auth/api";
import { betterAuth } from "better-auth/minimal";
import {
  admin,
  emailOTP,
  haveIBeenPwned,
  jwt,
  lastLoginMethod,
  magicLink,
  oAuthProxy,
  openAPI,
  twoFactor,
} from "better-auth/plugins";
import { and, eq } from "drizzle-orm";
import type { MacroTypeLambda } from "elysia";
import { Elysia, macroType } from "elysia";
import { Resend } from "resend";
import type Stripe from "stripe";

import { userTable } from "../../drizzle/schema";
import { orderService } from "../modules/orders/service";
import { isFullyRefunded } from "../modules/orders/stripe";
import {
  API_KEY_DEFAULT_DAYS,
  API_KEY_MAX_DAYS,
  DAY,
} from "../modules/users/constants";
import { loggerPlugin } from "./logger.plugin";

const resend = new Resend(env.RESEND_API_KEY);

const publicOrigin = (request?: Request) => {
  const origin = request?.headers.get(PUBLIC_ORIGIN_HEADER);
  return request &&
    origin &&
    origins.includes(origin) &&
    (!env.PROXY_SECRET || fromProxy(request, env.PROXY_SECRET))
    ? origin
    : undefined;
};

export const onOrigin = (url: string, origin: string) => {
  const { pathname, search } = new URL(url);
  return `${origin}${pathname}${search}`;
};

const publicLink = (url: string, request?: Request) => {
  const origin = publicOrigin(request);
  return origin ? onOrigin(url, origin) : url;
};
const from = "Spice World <noreply@teyik0.dev>";

export const API_KEY_PREFIX = "sw_";
const requiredScope = (method: string) =>
  method === "GET" || method === "HEAD" ? "mcp:read" : "mcp:write";

const IDENTITY_SCOPES = ["openid", "profile", "email", "offline_access"];

const grantsShopOnly = (body?: { oauth_query?: string; scope?: string }) => {
  const query = new URLSearchParams(body?.oauth_query ?? "");
  const resources = query.getAll("resource");
  const scopes = (body?.scope ?? query.get("scope") ?? "")
    .split(" ")
    .filter(Boolean);
  return (
    resources.length > 0 &&
    resources.every((resource) => shopMcpResourceUrls.includes(resource)) &&
    scopes.every((scope) => !scope.startsWith("mcp:"))
  );
};

export const auth = betterAuth({
  baseURL: {
    allowedHosts: origins.map((origin) => new URL(origin).host),
    fallback: env.BETTER_AUTH_URL,
  },
  database: drizzleAdapter(db, { provider: "pg" }),
  disabledPaths: ["/token", "/api-key/create", "/api-key/update"],
  trustedOrigins: origins,
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      if (ctx.path === "/oauth2/consent") {
        const session = await getSessionFromCtx<UserRow>(ctx, {
          disableCookieCache: true,
        });
        if (session && !isMcpAdmin(session.user) && !grantsShopOnly(ctx.body)) {
          throw new APIError("FORBIDDEN", {
            code: "MCP_ADMIN_REQUIRED",
            message:
              "Agent access requires an admin account with two-factor authentication.",
          });
        }
        return;
      }
      const emailSignIn =
        ctx.path === "/sign-in/magic-link" ||
        ctx.path === "/sign-in/email-otp" ||
        (ctx.path === "/email-otp/send-verification-otp" &&
          ctx.body?.type === "sign-in");
      if (!emailSignIn) {
        return;
      }
      const email = String(ctx.body?.email ?? "").toLowerCase();
      if (
        await db.$count(
          userTable,
          and(eq(userTable.email, email), eq(userTable.twoFactorEnabled, true)),
        )
      ) {
        throw new APIError("FORBIDDEN", {
          code: "TWO_FACTOR_REQUIRED",
          message:
            "This account uses two-factor authentication. Sign in with your password or a passkey.",
        });
      }
    }),
  },
  advanced: { database: { joins: true } },
  session: {
    cookieCache: {
      enabled: true,
      maxAge: 5 * 60,
    },
  },
  rateLimit: {
    enabled: true,
    window: 10, // time window in seconds
    max: 100, // max requests in the window
    customRules: {
      "/sign-in/email": {
        window: 10,
        max: 3,
      },
    },
  },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    sendResetPassword: async ({ user, url }, request?) => {
      const { error } = await resend.emails.send({
        from,
        to: [user.email],
        subject: "Spice World - Réinitialisez votre mot de passe",
        react: <ResetPassword resetLink={publicLink(url, request)} />,
      });
      if (error) {
        throw new Error(error.message);
      }
    },
    onPasswordReset: async ({ user }) => {
      await resend.emails.send({
        from,
        to: [user.email],
        subject: "Spice World - Votre mot de passe a été réinitialisé",
        react: <PasswordReset />,
      });
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }, request?) => {
      const { error } = await resend.emails.send({
        from,
        to: [user.email],
        subject: "Spice World - Confirmez votre adresse e-mail",
        react: <VerifyEmail verifyLink={publicLink(url, request)} />,
      });
      if (error) {
        throw new Error(error.message);
      }
    },
  },
  user: {
    additionalFields: {
      role: {
        type: "string",
        required: false,
        defaultValue: "user",
        input: false,
        returned: true,
      },
    },
    changeEmail: {
      enabled: true,
      sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
        const { error } = await resend.emails.send({
          from,
          to: [user.email],
          subject:
            "Spice World - Approuvez le changement de votre adresse email",
          react: (
            <ChangeEmailVerification newEmail={newEmail} verifyLink={url} />
          ),
        });
        if (error) {
          throw new Error(error.message);
        }
      },
    },
  },
  account: {
    accountLinking: {
      allowDifferentEmails: true,
    },
  },
  socialProviders: {
    google: {
      clientId: env.GOOGLE_CLIENT_ID ?? "",
      clientSecret: env.GOOGLE_CLIENT_SECRET,
    },
  },
  plugins: [
    jwt({ disableSettingJwtHeader: true }),
    mcp({
      loginPage: OAUTH_PAGES.signin,
      consentPage: OAUTH_PAGES.consent,
      resource: mcpResourceUrl,
      resources: shopMcpResourceUrls.map((identifier) => ({
        identifier,
        allowedScopes: [...IDENTITY_SCOPES, ...SHOP_SCOPES],
      })),
      clientRegistrationDefaultResources: shopMcpResourceUrls,
      scopes: [...IDENTITY_SCOPES, ...MCP_SCOPES, ...SHOP_SCOPES],
      refreshTokenReuseInterval: 0,
      clientRegistrationDefaultScopes: [
        "openid",
        "profile",
        "offline_access",
        "mcp:read",
        "shop:read",
      ],
      clientRegistrationAllowedScopes: ["mcp:write", "shop:write"],
    }),
    cimd({
      fetchClientMetadataResource,
      metadataProfile: "mcp-2026-07-28",
    }),
    openAPI(),
    admin(),
    twoFactor({ issuer: "Spice World", allowPasswordless: true }),
    passkey({ rpName: "Spice World" }),
    apiKey({
      defaultPrefix: API_KEY_PREFIX,
      requireName: true,
      keyExpiration: {
        defaultExpiresIn: API_KEY_DEFAULT_DAYS * DAY,
        minExpiresIn: 1,
        maxExpiresIn: API_KEY_MAX_DAYS,
      },
      rateLimit: { timeWindow: 60_000, maxRequests: 120 },
    }),
    haveIBeenPwned(),
    lastLoginMethod({ storeInDatabase: true }),
    emailOTP({
      disableSignUp: true,
      sendVerificationOTP: async ({ email, otp, type }) => {
        const { error } = await resend.emails.send({
          from,
          to: [email],
          subject: `Spice World - Votre code : ${otp}`,
          react: <OneTimeCode code={otp} purpose={type} />,
        });
        if (error) {
          throw new Error(error.message);
        }
      },
    }),
    magicLink({
      disableSignUp: true,
      sendMagicLink: async ({ email, url }, ctx) => {
        const { error } = await resend.emails.send({
          from,
          to: [email],
          subject: "Spice World - Votre lien de connexion",
          react: <MagicLink signInLink={publicLink(url, ctx?.request)} />,
        });
        if (error) {
          throw new Error(error.message);
        }
      },
    }),
    oAuthProxy({
      productionURL: env.BETTER_AUTH_PRODUCTION_URL ?? env.BETTER_AUTH_URL,
    }),
    stripe({
      stripeClient,
      stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET,
      createCustomerOnSignUp: true,
      onEvent: async (event: Stripe.Event) => {
        switch (event.type) {
          case "checkout.session.completed": {
            const {
              id,
              metadata,
              payment_intent,
              payment_status,
              amount_total,
            } = event.data.object;
            if (payment_status !== "unpaid" && metadata?.orderId) {
              const order = await orderService.handleOrderPaid(
                id,
                metadata.orderId,
                typeof payment_intent === "string" ? payment_intent : null,
                amount_total,
              );
              if (order instanceof Error) {
                throw new Error(order.detail); // Better Auth answers 400: Stripe retries
              }
            }
            break;
          }
          case "checkout.session.async_payment_failed":
          case "checkout.session.expired": {
            const { id, metadata } = event.data.object;
            if (metadata?.orderId) {
              await orderService.cancelPending(id, metadata.orderId);
            }
            break;
          }
          case "refund.created":
          case "refund.updated": {
            const { charge, payment_intent, status } = event.data.object;
            if (
              status === "succeeded" &&
              typeof payment_intent === "string" &&
              typeof charge === "string" &&
              (await isFullyRefunded(charge))
            ) {
              const order =
                await orderService.handleOrderRefunded(payment_intent);
              if (order instanceof Error) {
                throw new Error(order.detail);
              }
            }
            break;
          }
          default:
        }
      },
    }),
    i18n({
      translations: {
        en: locales.en,
        fr: {
          ...locales.fr,
          INVALID_BACKUP_CODE: "Code de secours invalide.",
          INVALID_CODE: "Code invalide.",
          INVALID_OTP: "Code invalide.",
          INVALID_TWO_FACTOR_COOKIE:
            "Session de vérification expirée. Reconnectez-vous.",
          OTP_EXPIRED: "Ce code a expiré. Demandez-en un nouveau.",
          OTP_HAS_EXPIRED: "Ce code a expiré. Demandez-en un nouveau.",
          PASSWORD_COMPROMISED:
            "Ce mot de passe figure dans une fuite de données. Choisissez-en un autre.",
          TOO_MANY_ATTEMPTS: "Trop de tentatives. Demandez un nouveau code.",
          TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE:
            "Trop de tentatives. Demandez un nouveau code.",
        },
      },
    }),
  ],
});

export const requestOrigin = (request: Request) =>
  publicOrigin(request) ?? new URL(request.url).origin;

export const authHandler = (request: Request) => {
  const origin = publicOrigin(request);
  if (!origin) {
    return auth.handler(request);
  }
  const proxied = new Request(onOrigin(request.url, origin), request);
  proxied.headers.set("host", new URL(origin).host);
  return auth.handler(proxied);
};

export type User = typeof auth.$Infer.Session.user;

export const isAdmin = (user: User | null) => user?.role === "admin";

type UserRow = typeof userTable.$inferSelect;

export const isActive = (user: Pick<UserRow, "banExpires" | "banned">) =>
  !(user.banned && (!user.banExpires || user.banExpires > new Date()));

export const isMcpAdmin = (
  user: Pick<UserRow, "banExpires" | "banned" | "role" | "twoFactorEnabled">,
) => user.role === "admin" && user.twoFactorEnabled && isActive(user);

export interface Delegation {
  agent: { id: string; via: "api-key" | "chat" | "mcp" };
  apiKeyScopes?: ReadonlySet<string>;
  user: User;
}

export const delegatedUsers = new WeakMap<Request, Delegation>();

const apiKeyDelegation = async (
  key: string | null,
): Promise<Delegation | null> => {
  if (!key) {
    return null;
  }
  const { key: verified } = await auth.api.verifyApiKey({ body: { key } });
  if (!verified) {
    return null;
  }
  const [user] = await db
    .select()
    .from(userTable)
    .where(eq(userTable.id, verified.referenceId));
  return user && isMcpAdmin(user)
    ? {
        agent: { id: verified.id, via: "api-key" },
        apiKeyScopes: new Set(
          (verified.permissions?.mcp ?? []).map((action) => `mcp:${action}`),
        ),
        user,
      }
    : null;
};

export interface AccessContext extends MacroTypeLambda {
  output: "optional" extends this["input"]
    ? { user: User | null }
    : { user: User };
}

export const betterAuthPlugin = new Elysia({
  normalize: false,
  name: "better-auth",
  tags: ["Auth"],
})
  .use(loggerPlugin)
  .macro({
    access: (level: "optional" | "login" | "admin") => ({
      $type: macroType<AccessContext>(),
      async derive({ log, request, problem, set }) {
        const delegation =
          delegatedUsers.get(request) ??
          (level === "admin"
            ? await apiKeyDelegation(request.headers.get("x-api-key"))
            : null);
        const user =
          delegation?.user ??
          (
            await auth.api.getSession({
              headers: request.headers,
              query: { disableCookieCache: level !== "optional" },
            })
          )?.user ??
          null;
        log.set({
          user: user ? { id: user.id, role: user.role } : { role: "anonymous" },
          agent: delegation?.agent,
        });

        if (!user && level !== "optional") {
          return problem("Unauthorized");
        }

        if (level === "admin" && user && user.role !== "admin") {
          return problem("Forbidden");
        }

        if (level === "admin" && user && !user.twoFactorEnabled) {
          return problem("Forbidden", {
            code: "TWO_FACTOR_SETUP_REQUIRED",
            detail: "Admins must enable two-factor authentication.",
          });
        }

        const scope = requiredScope(request.method);
        if (delegation?.apiKeyScopes && !delegation.apiKeyScopes.has(scope)) {
          return problem("Forbidden", {
            code: "INSUFFICIENT_SCOPE",
            detail: `This API key lacks the ${scope} scope.`,
          });
        }

        if (isAdmin(user)) {
          set.headers["cache-control"] = "private, no-store";
        }

        return { user };
      },
    }),
  });
