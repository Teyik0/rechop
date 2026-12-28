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

const dashboard = new URL(env.DASHBOARD_URL).origin;

const discovered = (headers: Record<string, string>) =>
  authHandler(
    new Request(
      "http://api.internal/api/auth/.well-known/openid-configuration",
      { headers },
    ),
  );

const issuerSeenBy = async (headers: Record<string, string>) =>
  ((await (await discovered(headers)).json()) as { issuer: string }).issuer;

const notServed = async (headers: Record<string, string>) => {
  const response = await discovered(headers);
  expect(response.status).toBe(404);
  expect(await response.json()).toMatchObject({ code: "ACCOUNTS_NOT_SERVED" });
};

describe.concurrent("public origin", () => {
  test("makes the dashboard the issuer when its proxy sends the secret", async () => {
    expect(
      await issuerSeenBy({
        [PROXY_SECRET_HEADER]: PROXY_SECRET,
        [PUBLIC_ORIGIN_HEADER]: dashboard,
      }),
    ).toBe(authIssuer(dashboard));
    expect(await issuerSeenBy({})).toBe(authIssuer(env.BETTER_AUTH_URL));
  });

  test("answers nothing on a store, nor to a public origin sent without the proxy secret", async () => {
    await notServed({
      [PROXY_SECRET_HEADER]: PROXY_SECRET,
      [PUBLIC_ORIGIN_HEADER]: shopOrigin,
    });
    await notServed({ [PUBLIC_ORIGIN_HEADER]: dashboard });
    await notServed({
      [PROXY_SECRET_HEADER]: "forged",
      [PUBLIC_ORIGIN_HEADER]: dashboard,
    });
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
        [PUBLIC_ORIGIN_HEADER]: dashboard,
      }),
    ).toEqual([401, 429]);
    expect(await statuses({ [PROXY_SECRET_HEADER]: "forged" })).toEqual([
      401, 429,
    ]);
  });
});
