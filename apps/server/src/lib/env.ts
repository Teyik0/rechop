import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import { Value } from "typebox/value";

const isDeployed = (nodeEnv: string) =>
  nodeEnv === "production" || nodeEnv === "preview";

const envSchema = t.Refine(
  t.Object({
    DATABASE_URL: t.String({ format: "uri" }),
    UPLOADTHING_TOKEN: t.String({ minLength: 1 }),
    BETTER_AUTH_SECRET: t.String({ minLength: 1 }),
    BETTER_AUTH_URL: t.String({
      format: "uri",
      default: "http://localhost:3001",
    }),
    // Set on PR previews only: OAuth providers redirect to this registered URL,
    // which hands the session back to BETTER_AUTH_URL (Better Auth oAuthProxy).
    BETTER_AUTH_PRODUCTION_URL: t.Optional(t.String({ format: "uri" })),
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
    WEB_ORIGINS: t.String({
      pattern: "^https?://[^/,\\s*]+(,https?://[^/,\\s*]+)*$",
      default:
        "http://localhost:3000,http://localhost:3001,http://localhost:4172,http://localhost:5174",
    }),
    SHOP_ORIGINS: t.String({
      pattern: "^https?://[^/,\\s*]+(,https?://[^/,\\s*]+)*$",
      default: "http://localhost:4172",
    }),
    STRIPE_SECRET_KEY: t.String({ minLength: 1 }),
    STRIPE_WEBHOOK_SECRET: t.String({ minLength: 1 }),
    STRIPE_PUBLISHABLE_KEY: t.String({ minLength: 1 }),
    RESEND_API_KEY: t.String(),

    GOOGLE_CLIENT_ID: t.String({ minLength: 1 }),
    GOOGLE_CLIENT_SECRET: t.String({ minLength: 1 }),
    AXIOM_TOKEN: t.Optional(t.String({ minLength: 1 })),

    DASHBOARD_URL: t.String({
      format: "uri",
      default: "http://localhost:5174",
    }),
    AI_API_KEY: t.Optional(t.String({ minLength: 1 })),
    GOOGLE_ADDRESS_KEY: t.Optional(t.String({ minLength: 1 })),
    PROXY_SECRET: t.Optional(t.String({ minLength: 32 })),
    BEHIND_EDGE: t.Optional(t.Literal("1")),

    // CDN purge through the Vercel REST API: required when deployed (lib/cdn.ts)
    VERCEL_PURGE_TOKEN: t.Optional(t.String({ minLength: 1 })),
    VERCEL_PROJECT_IDS: t.Optional(t.String({ minLength: 1 })),
    VERCEL_TEAM_ID: t.Optional(t.String({ minLength: 1 })),
    VERCEL_ENV: t.Optional(
      t.Union([
        t.Literal("production"),
        t.Literal("preview"),
        t.Literal("development"),
      ]),
    ),
  }),
  ({ AXIOM_TOKEN, NODE_ENV }) => !isDeployed(NODE_ENV) || Boolean(AXIOM_TOKEN),
  () => "AXIOM_TOKEN is required in production and preview",
);
export type EnvSchema = UnwrapSchema<typeof envSchema>;

/**
 * Validate environment variables using TypeBox and Value.Parse.
 * Throws immediately if core required vars are missing or invalid.
 * Warns about missing feature vars in dev, throws in production.
 */
function validateEnv(): EnvSchema {
  const parsed = Value.Parse(
    envSchema,
    Value.Default(envSchema, {
      DATABASE_URL: process.env.DATABASE_URL,
      UPLOADTHING_TOKEN: process.env.UPLOADTHING_TOKEN,
      BETTER_AUTH_SECRET: process.env.BETTER_AUTH_SECRET,
      BETTER_AUTH_URL: process.env.BETTER_AUTH_URL,
      BETTER_AUTH_PRODUCTION_URL: process.env.BETTER_AUTH_PRODUCTION_URL,
      GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
      GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
      RESEND_API_KEY: process.env.RESEND_API_KEY,
      AXIOM_TOKEN: process.env.AXIOM_TOKEN || undefined,
      DASHBOARD_URL: process.env.DASHBOARD_URL,
      AI_API_KEY: process.env.AI_API_KEY,
      GOOGLE_ADDRESS_KEY: process.env.GOOGLE_ADDRESS_KEY || undefined,
      PROXY_SECRET: process.env.PROXY_SECRET,
      BEHIND_EDGE: process.env.BEHIND_EDGE,
      STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY,
      STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET,
      STRIPE_PUBLISHABLE_KEY: process.env.STRIPE_PUBLISHABLE_KEY,
      NODE_ENV: process.env.NODE_ENV,
      PORT: process.env.PORT,
      WEB_ORIGINS: process.env.WEB_ORIGINS,
      SHOP_ORIGINS: process.env.SHOP_ORIGINS,
      VERCEL_PURGE_TOKEN: process.env.VERCEL_PURGE_TOKEN,
      VERCEL_PROJECT_IDS: process.env.VERCEL_PROJECT_IDS,
      VERCEL_TEAM_ID: process.env.VERCEL_TEAM_ID,
      VERCEL_ENV: process.env.VERCEL_ENV,
    }),
  );

  return parsed;
}

// Run validation immediately on module load and get the parsed result
export const env = validateEnv();

export const deployed = isDeployed(env.NODE_ENV);

export const deploymentEnvironment = env.VERCEL_ENV ?? env.NODE_ENV;

export const shopOrigins = env.SHOP_ORIGINS.split(",");

export const origins = [
  ...new Set([...env.WEB_ORIGINS.split(","), ...shopOrigins]),
];

if (origins.some((origin) => new URL(origin).origin !== origin)) {
  throw new Error(
    `WEB_ORIGINS and SHOP_ORIGINS must list canonical origins: ${origins.join(",")}`,
  );
}

export const authIssuer = (url: string) => new URL("/api/auth", url).href;

export const mcpResourceUrl = new URL("/mcp", env.DASHBOARD_URL).href;

export const MCP_SCOPES = ["mcp:read", "mcp:write"];
export const SHOP_SCOPES = ["shop:read", "shop:write"];

export const shopMcpResourceUrls = shopOrigins.map(
  (origin) => new URL("/shop/mcp", origin).href,
);

export const apiUrl = new URL("/api", env.DASHBOARD_URL).href;
