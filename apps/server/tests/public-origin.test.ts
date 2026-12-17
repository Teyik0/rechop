import { describe, expect, test } from "bun:test";

import {
  EDGE_IP_HEADER,
  PROXY_SECRET_HEADER,
  PUBLIC_ORIGIN_HEADER,
} from "@rechop/server/client";

const PROXY_SECRET = "a-proxy-secret-long-enough-for-the-env-schema";
Bun.env.PROXY_SECRET = PROXY_SECRET;
const { authIssuer, env } = await import("@rechop/server/lib/env");
const { authHandler } = await import("@rechop/server/plugins/auth.plugin");
const { SHOP_HOSTS } = await import("./utils/stores");

const shopOrigin = `http://${SHOP_HOSTS[0]}`;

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

  test("limits visitors by address, never the fronts rendering for all of them", async () => {
    const statuses = async (headers: Record<string, string>) => {
      const responses = await Promise.all(
        Array.from({ length: 120 }, () =>
          authHandler(
            new Request("http://api.internal/api/auth/organization/list", {
              headers,
            }),
          ),
        ),
      );
      return [...new Set(responses.map(({ status }) => status))].toSorted();
    };
    const secret = { [PROXY_SECRET_HEADER]: PROXY_SECRET };
    expect(await statuses(secret)).toEqual([401]);
    expect(
      await statuses({
        ...secret,
        [EDGE_IP_HEADER]: "203.0.113.60",
        [PUBLIC_ORIGIN_HEADER]: shopOrigin,
      }),
    ).toEqual([401, 429]);
    expect(await statuses({ [PROXY_SECRET_HEADER]: "forged" })).toEqual([
      401, 429,
    ]);
  });
});
