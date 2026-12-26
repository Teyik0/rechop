import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import { Value } from "typebox/value";

import { isLiveKey } from "./stripe-key";

const isDeployed = (nodeEnv: string) =>
  nodeEnv === "production" || nodeEnv === "preview";

const LOCAL_CARRIER_KEYS_SECRET = "seals-the-carrier-keys-of-this-machine";

const settings = t.Refine(
  t.Object({
    DATABASE_URL: t.String({ format: "uri" }),
    UPLOADTHING_TOKEN: t.String({ minLength: 1 }),
    BETTER_AUTH_SECRET: t.String({ minLength: 1 }),
    BETTER_AUTH_URL: t.String({
      format: "uri",
      default: "http://localhost:3001",
    }),
    NODE_ENV: t.Union(
      [
        t.Literal("development"),
        t.Literal("test"),
        t.Literal("production"),
        t.Literal("preview"),
      ],
      { default: "development" },
    ),
    PORT: t.String({ default: "3001" }),
    SOCKET_PATH: t.Optional(t.String({ minLength: 1 })),
    STOREFRONT_SOCKET: t.Optional(t.String({ minLength: 1 })),
    STRIPE_SECRET_KEY: t.String({ pattern: "^(sk|rk)_(test|live)_" }),
    STRIPE_CONNECT_WEBHOOK_SECRET: t.String({ minLength: 1 }),
    STRIPE_BILLING_WEBHOOK_SECRET: t.Optional(t.String({ minLength: 1 })),
    RESEND_API_KEY: t.String(),

    GOOGLE_CLIENT_ID: t.Optional(t.String({ minLength: 1 })),
    GOOGLE_CLIENT_SECRET: t.Optional(t.String({ minLength: 1 })),
    AXIOM_TOKEN: t.Optional(t.String({ minLength: 1 })),

    DASHBOARD_URL: t.String({
      format: "uri",
      default: "http://localhost:5174",
    }),
    AI_API_KEY: t.Optional(t.String({ minLength: 1 })),
    GOOGLE_ADDRESS_KEY: t.Optional(t.String({ minLength: 1 })),
    CARRIER_KEYS_SECRET: t.String({
      minLength: 32,
      default: LOCAL_CARRIER_KEYS_SECRET,
    }),
    PROXY_SECRET: t.Optional(t.String({ minLength: 32 })),
    BEHIND_EDGE: t.Optional(t.Literal("1")),
  }),
  ({ AXIOM_TOKEN, CARRIER_KEYS_SECRET, NODE_ENV, PROXY_SECRET }) =>
    !isDeployed(NODE_ENV) ||
    Boolean(
      AXIOM_TOKEN &&
      PROXY_SECRET &&
      CARRIER_KEYS_SECRET !== LOCAL_CARRIER_KEYS_SECRET,
    ),
  () =>
    "AXIOM_TOKEN, CARRIER_KEYS_SECRET and PROXY_SECRET are required in production and preview: without the second, the carrier keys of the merchants would be sealed with a public key; without the last, any request could name the public origin it comes from",
);
const withGoogle = t.Refine(
  settings,
  ({ GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, NODE_ENV }) =>
    NODE_ENV === "preview" || Boolean(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET),
  () =>
    "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required: only a preview runs without the Google sign-in",
);
const envSchema = t.Refine(
  withGoogle,
  ({ NODE_ENV, STRIPE_SECRET_KEY }) =>
    NODE_ENV === "production" || !isLiveKey(STRIPE_SECRET_KEY),
  () =>
    "STRIPE_SECRET_KEY is a live key: only production may use one, anywhere else it would charge real cards",
);
export type EnvSchema = UnwrapSchema<typeof envSchema>;

function validateEnv(): EnvSchema {
  const values = Value.Default(envSchema, {
    DATABASE_URL: process.env.DATABASE_URL,
    UPLOADTHING_TOKEN: process.env.UPLOADTHING_TOKEN,
    BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
    BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
    GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
    GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    AXIOM_TOKEN: process.env.AXIOM_TOKEN || undefined,
    DASHBOARD_URL: process.env.DASHBOARD_URL,
    AI_API_KEY: process.env.AI_API_KEY,
    GOOGLE_ADDRESS_KEY: process.env.GOOGLE_ADDRESS_KEY || undefined,
    CARRIER_KEYS_SECRET: process.env.CARRIER_KEYS_SECRET || undefined,
    PROXY_SECRET: process.env.PROXY_SECRET,
    BEHIND_EDGE: process.env.BEHIND_EDGE,
    STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
    STRIPE_CONNECT_WEBHOOK_SECRET: process.env.STRIPE_CONNECT_WEBHOOK_SECRET,
    STRIPE_BILLING_WEBHOOK_SECRET:
      process.env.STRIPE_BILLING_WEBHOOK_SECRET || undefined,
    NODE_ENV: Bun.env.NODE_ENV,
    PORT: process.env.PORT,
    SOCKET_PATH: process.env.SOCKET_PATH,
    STOREFRONT_SOCKET: process.env.STOREFRONT_SOCKET,
  });
  if (!Value.Check(envSchema, values)) {
    const problems = Value.Errors(envSchema, values).map(
      ({ instancePath, message }) => `${instancePath} ${message}`.trim(),
    );
    throw new Error(`Invalid settings: ${problems.join("; ")}`);
  }
  return values;
}

// Run validation immediately on module load and get the parsed result
export const env = validateEnv();

export const deployed = isDeployed(env.NODE_ENV);

export const authIssuer = (url: string) => new URL("/api/auth", url).href;

export const mcpResourceUrl = new URL("/mcp", env.DASHBOARD_URL).href;

export const apiUrl = new URL("/api", env.DASHBOARD_URL).href;

export const publicApiUrl = deployed
  ? env.DASHBOARD_URL.replace("://dashboard", "://api")
  : `http://localhost:${env.PORT}`;

export const deployment = new URL(env.BETTER_AUTH_URL).host;
