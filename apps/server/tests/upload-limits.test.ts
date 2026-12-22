import { afterAll, describe, expect, spyOn, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { env } from "@rechop/server/lib/env";

import { testDb } from "./setup";
import { createSessionCookie, file, named } from "./utils/helper";

env.UPLOADTHING_TOKEN = Buffer.from(
  JSON.stringify({ apiKey: "sk_test_none", appId: "none", regions: ["none"] }),
).toString("base64");
const { categoryRouter } = await import("@rechop/server/modules/categories");

const api = treaty(categoryRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});
const HOST = ".ingest.uploadthing.com";
const refused = () =>
  new Response("Rate limit exceeded", {
    status: 429,
    headers: { "retry-after": "1" },
  });

describe("upload limits", () => {
  const { fetch } = globalThis;
  const sent = new Map<string, number>();
  const sizes: number[] = [];
  const network = spyOn(globalThis, "fetch").mockImplementation(
    Object.assign(async (...[input, init]: Parameters<typeof fetch>) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (!url.host.endsWith(HOST)) {
        return await fetch(input, init);
      }
      const tries = (sent.get(url.pathname) ?? 0) + 1;
      sent.set(url.pathname, tries);
      const body = await new Response(init?.body).formData();
      sizes.push((body.get("file") as File).size);
      const address = `https://files.test${url.pathname}`;
      return tries === 1
        ? refused()
        : Response.json({
            url: address,
            appUrl: address,
            ufsUrl: address,
            fileHash: "hash",
          });
    }, fetch),
  );

  afterAll(() => {
    network.mockRestore();
  });

  test("sends a file again when the upload service asks to wait", async () => {
    const { data, status } = await api.categories.post({
      translations: named("patient uploads"),
      file: file(`${import.meta.dir}/public/cumin.webp`),
    });

    expect(status).toBe(201);
    expect(data?.image.urlThumb).toStartWith("https://files.test/");
    expect([...sent.values()]).toEqual([2, 2, 2]);
    expect(sizes).toHaveLength(6);
    expect(new Set(sizes).size).toBe(3);
    expect(Math.min(...sizes)).toBeGreaterThan(0);
  });
});
