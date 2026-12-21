import { aot } from "elysia/plugin/aot/bun";

const ENTRY = "src/index.ts";

const PLACEHOLDER_SETTINGS = {
  NODE_ENV: "test",
  DATABASE_URL: "postgres://build@build.invalid/build",
  UPLOADTHING_TOKEN: "build",
  BETTER_AUTH_SECRET: "a-secret-used-by-no-real-account",
  RESEND_API_KEY: "re_build",
  GOOGLE_CLIENT_ID: "build",
  GOOGLE_CLIENT_SECRET: "build",
  STRIPE_SECRET_KEY: "sk_test_build",
  STRIPE_CONNECT_WEBHOOK_SECRET: "whsec_build",
  STRIPE_PUBLISHABLE_KEY: "pk_test_build",
};
Object.assign(process.env, PLACEHOLDER_SETTINGS);

await Bun.build({
  entrypoints: [ENTRY],
  target: "bun",
  plugins: [aot(ENTRY, { target: "bun" })],
  compile: {
    aot: true,
    trim: true,
    autoloadDotenv: true,
    disallowCodeGenerationFromStrings: true,
    outfile: "dist/server",
  },
});
process.exit(0);
