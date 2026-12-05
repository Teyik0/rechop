import { describe, expect, test } from "bun:test";

import {
  PROXY_SECRET_HEADER,
  PUBLIC_ORIGIN_HEADER,
} from "@spice-world/server/client";

const PROXY_SECRET = "a-proxy-secret-long-enough-for-the-env-schema";
Bun.env.PROXY_SECRET = PROXY_SECRET;
const { authIssuer, env, shopMcpResourceUrls } =
  await import("@spice-world/server/lib/env");
const { authHandler } = await import("@spice-world/server/plugins/auth.plugin");

const [shop] = shopMcpResourceUrls;
const shopOrigin = new URL(shop ?? "").origin;

const issuerSeenBy = async (headers: Record<string, string>) => {
  const response = await authHandler(
    new Request(
      "http://api.internal/api/auth/.well-known/openid-configuration",
      {
        headers: { [PUBLIC_ORIGIN_HEADER]: shopOrigin, ...headers },
      },
    ),
  );
  return ((await response.json()) as { issuer: string }).issuer;
};

describe.concurrent("public origin", () => {
  test("makes the shop the issuer when its proxy sends the secret", async () => {
    expect(await issuerSeenBy({ [PROXY_SECRET_HEADER]: PROXY_SECRET })).toBe(
      authIssuer(shopOrigin),
    );
  });

  test("ignores a public origin sent without the proxy secret", async () => {
    expect(await issuerSeenBy({})).toBe(authIssuer(env.BETTER_AUTH_URL));
    expect(await issuerSeenBy({ [PROXY_SECRET_HEADER]: "forged" })).toBe(
      authIssuer(env.BETTER_AUTH_URL),
    );
  });
});
