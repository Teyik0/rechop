import { drizzleAdapter } from "@better-auth/drizzle-adapter/relations-v2";
import { passkey } from "@better-auth/passkey";
import { stripe } from "@better-auth/stripe";
import ChangeEmailVerification from "@spice-world/emails/src/change-email-verification";
import MagicLink from "@spice-world/emails/src/magic-link";
import OneTimeCode from "@spice-world/emails/src/one-time-code";
import PasswordReset from "@spice-world/emails/src/password-reset";
import ResetPassword from "@spice-world/emails/src/reset-password";
import VerifyEmail from "@spice-world/emails/src/spiceworld-welcome";
import { db } from "@spice-world/server/lib/db";
import { env, origins } from "@spice-world/server/lib/env";
import { stripeClient } from "@spice-world/server/lib/stripe";
import { APIError, createAuthMiddleware } from "better-auth/api";
import { betterAuth } from "better-auth/minimal";
import {
  admin,
  emailOTP,
  haveIBeenPwned,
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
import { loggerPlugin } from "./logger.plugin";

const resend = new Resend(env.RESEND_API_KEY);
const from = "Spice World <noreply@teyik0.dev>";

export const auth = betterAuth({
  database: drizzleAdapter(db, { provider: "pg" }),
  trustedOrigins: origins,
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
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
    sendResetPassword: async ({ user, url }) => {
      await resend.emails.send({
        from,
        to: [user.email],
        subject: "Spice World - Réinitialisez votre mot de passe",
        react: <ResetPassword resetLink={url} />,
      });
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
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      await resend.emails.send({
        from,
        to: [user.email],
        subject: "Spice World - Verify your email",
        react: <VerifyEmail verifyLink={url} />,
      });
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
    openAPI(),
    admin(),
    twoFactor({ issuer: "Spice World", allowPasswordless: true }),
    passkey({ rpName: "Spice World" }),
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
      sendMagicLink: async ({ email, url }) => {
        const { error } = await resend.emails.send({
          from,
          to: [email],
          subject: "Spice World - Votre lien de connexion",
          react: <MagicLink signInLink={url} />,
        });
        if (error) {
          throw new Error(error.message);
        }
      },
    }),
    oAuthProxy({
      currentURL: env.BETTER_AUTH_URL,
      productionURL: env.BETTER_AUTH_PRODUCTION_URL,
    }),
    stripe({
      stripeClient,
      stripeWebhookSecret: env.STRIPE_WEBHOOK_SECRET,
      createCustomerOnSignUp: true,
      onEvent: async (event: Stripe.Event) => {
        switch (event.type) {
          case "checkout.session.completed": {
            const { id, metadata, payment_intent, payment_status } =
              event.data.object;
            if (payment_status !== "unpaid" && metadata?.orderId) {
              const order = await orderService.handleOrderPaid(
                id,
                metadata.orderId,
                typeof payment_intent === "string" ? payment_intent : null,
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
  ],
});

export type User = typeof auth.$Infer.Session.user;

export const isAdmin = (user: User | null) => user?.role === "admin";

interface AccessContext extends MacroTypeLambda {
  output: "optional" extends this["input"]
    ? {
        [K in keyof typeof auth.$Infer.Session]:
          (typeof auth.$Infer.Session)[K] | null;
      }
    : typeof auth.$Infer.Session;
}

export const betterAuthPlugin = new Elysia({
  name: "better-auth",
  tags: ["Auth"],
})
  .use(loggerPlugin)
  .macro({
    access: (level: "optional" | "login" | "admin") => ({
      $type: macroType<AccessContext>(),
      async derive({ log, request: { headers }, problem, set }) {
        const session = await auth.api.getSession({
          headers,
          query: { disableCookieCache: level !== "optional" },
        });
        log.set({
          user: session
            ? { id: session.user.id, role: session.user.role }
            : { role: "anonymous" },
        });

        if (!session && level !== "optional") {
          return problem("Unauthorized");
        }

        if (level === "admin" && session && session.user.role !== "admin") {
          return problem("Forbidden");
        }

        if (level === "admin" && session && !session.user.twoFactorEnabled) {
          return problem("Forbidden", {
            code: "TWO_FACTOR_SETUP_REQUIRED",
            detail: "Admins must enable two-factor authentication.",
          });
        }

        if (isAdmin(session?.user ?? null)) {
          set.headers["cache-control"] = "private, no-store";
        }

        return {
          user: session?.user ?? null,
          session: session?.session ?? null,
        };
      },
    }),
  });
