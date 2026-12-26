import { describe, expect, test } from "bun:test";

const REQUIRED = {
  DATABASE_URL: "postgres://env@env.invalid/env",
  UPLOADTHING_TOKEN: "env",
  BETTER_AUTH_SECRET: "a-secret-used-by-no-real-account",
  RESEND_API_KEY: "re_env",
  GOOGLE_CLIENT_ID: "env",
  GOOGLE_CLIENT_SECRET: "env",
  STRIPE_CONNECT_WEBHOOK_SECRET: "whsec_env",
  AXIOM_TOKEN: "env",
  PROXY_SECRET: "a-proxy-secret-used-by-no-server",
  CARRIER_KEYS_SECRET: "a-secret-that-seals-the-keys-of-no-merchant",
};

const starts = async (
  NODE_ENV: string,
  STRIPE_SECRET_KEY: string,
  settings: Partial<typeof REQUIRED> = REQUIRED,
) => {
  const child = Bun.spawn(
    [process.execPath, "--no-env-file", "src/lib/env.ts"],
    {
      cwd: `${import.meta.dir}/..`,
      env: { ...settings, NODE_ENV, STRIPE_SECRET_KEY },
      stderr: "pipe",
    },
  );
  const [code, errors] = await Promise.all([
    child.exited,
    new Response(child.stderr).text(),
  ]);
  return code === 0 ? "starts" : errors;
};

describe.concurrent("Stripe key", () => {
  test.each(["development", "test", "preview", "production"])(
    "a test key starts in %s, without a publishable key",
    async (nodeEnv) => {
      expect(await starts(nodeEnv, "sk_test_env")).toBe("starts");
    },
  );

  test.each(["development", "test", "preview"])(
    "a live key is refused in %s, a restricted one too",
    async (nodeEnv) => {
      const outcomes = await Promise.all(
        ["sk_live_env", "rk_live_env"].map((key) => starts(nodeEnv, key)),
      );
      for (const outcome of outcomes) {
        expect(outcome).toContain("STRIPE_SECRET_KEY is a live key");
      }
    },
  );

  test("a key of neither mode is refused, and never shown", async () => {
    const outcome = await starts("preview", " sk_live_env");
    expect(outcome).toContain("/STRIPE_SECRET_KEY must match pattern");
    expect(outcome).not.toContain("sk_live_env");
  });

  test("a live key starts in production", async () => {
    expect(await starts("production", "sk_live_env")).toBe("starts");
    expect(await starts("production", "rk_live_env")).toBe("starts");
  });
});

describe.concurrent("Google sign-in", () => {
  const { GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, ...others } = REQUIRED;
  const withoutGoogle = (nodeEnv: string) =>
    starts(nodeEnv, "sk_test_env", others);

  test("only a preview starts without its settings", async () => {
    expect(await withoutGoogle("preview")).toBe("starts");
    expect(await withoutGoogle("production")).toContain(
      "GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required",
    );
  });
});

describe.concurrent("Secret that seals the carrier keys", () => {
  test("has a local default, which no deployment may use", async () => {
    const without = { ...REQUIRED, CARRIER_KEYS_SECRET: "" };
    expect(await starts("development", "sk_test_env", without)).toBe("starts");
    for (const nodeEnv of ["preview", "production"]) {
      // biome-ignore lint/performance/noAwaitInLoops: two processes at most on a small machine
      const outcome = await starts(nodeEnv, "sk_test_env", without);
      expect(outcome).toContain("CARRIER_KEYS_SECRET");
    }
  });
});
