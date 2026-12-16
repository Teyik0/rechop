import { afterAll, describe, expect, test } from "bun:test";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { treaty } from "@elysia/eden";
import { PROXY_SECRET_HEADER } from "@rechop/server/client";

import { testDb } from "./setup";

const secret = "a-proxy-secret-long-enough-for-the-env-schema";
const directory = await mkdtemp(join(tmpdir(), "shop-"));
const unix = join(directory, "shop.sock");
Bun.env.PROXY_SECRET = secret;
Bun.env.STOREFRONT_SOCKET = unix;
const { REVALIDATE_PATH, revalidateRoute } =
  await import("@rechop/server/revalidate");
const { productsRouter } = await import("@rechop/server/modules/products");
const { createSessionCookie, createTestProducts, LOCALE } =
  await import("./utils/helper");
const { SHOP_HOSTS } = await import("./utils/stores");
const cookie = await createSessionCookie(testDb);

const received: string[][] = [];
const storefront = revalidateRoute(secret, (tags) => {
  received.push(tags);
  return Promise.resolve(true);
}).listen({ unix });

afterAll(async () => {
  await storefront.stop();
  await rm(directory, { recursive: true });
});

describe("storefront revalidation", () => {
  test("a product edit reaches the storefront with the tags of the merchant's shops", async () => {
    const [product] = await createTestProducts(testDb, 1);
    if (!product) {
      throw new Error("No product was created");
    }
    const { status } = await treaty(productsRouter, { headers: { cookie } })
      .products({ id: product.id })
      .patch(
        { translations: { update: [{ locale: LOCALE, description: "new" }] } },
        { headers: { cookie, "x-version": product.version } },
      );
    expect(status).toBe(200);
    expect(received.flat()).toEqual(
      expect.arrayContaining([
        `product:${product.id}`,
        ...SHOP_HOSTS.map((host) => `host:${host}`),
      ]),
    );
  });

  test("refuses anyone without the secret", async () => {
    const before = received.length;
    const call = async (headers: Record<string, string>) => {
      const { status } = await fetch(`http://shop.example${REVALIDATE_PATH}`, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify({ stale: ["host:shop.example"], gone: [] }),
        unix,
      });
      return status;
    };
    expect(
      await Promise.all([call({}), call({ [PROXY_SECRET_HEADER]: "forged" })]),
    ).toEqual([404, 404]);
    expect(received).toHaveLength(before);
  });
});
