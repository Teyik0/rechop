import { afterAll, beforeAll, describe, expect, spyOn, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { publicDns } from "@rechop/server/lib/dns";
import { env } from "@rechop/server/lib/env";
import { storeRouter } from "@rechop/server/modules/stores";
import { corsPlugin, siteCorsPlugin } from "@rechop/server/plugins/cors.plugin";
import { and, eq } from "drizzle-orm";
import { Elysia } from "elysia";

import { storeSiteTable } from "../drizzle/schema";
import { testDb } from "./setup";
import {
  createMember,
  createShop,
  expectDefined,
  expectNoDrift,
  randomLowerString,
} from "./utils/helper";

const PROOF_VALUE = /^rechop-verify=[0-9a-f]{64}$/u;

const published = new Map<string, string[]>();
const unreachable = new Set<string>();
const txt = spyOn(publicDns, "txt");

beforeAll(() => {
  txt.mockImplementation((name) =>
    unreachable.has(name)
      ? Promise.reject(new Error("DNS down"))
      : Promise.resolve(published.get(name) ?? []),
  );
});

afterAll(() => txt.mockRestore());

const api = new Elysia().use(siteCorsPlugin).use(corsPlugin).use(storeRouter);

const merchant = async () => {
  const { cookie } = await createMember(testDb);
  const shop = await createShop(cookie);
  return { shop, stores: treaty(storeRouter, { headers: { cookie } }).stores };
};

const site = () => `shop-${randomLowerString(10)}.example.com`;

const publicCall = (storeId: string, origin: string, method = "GET") =>
  api.handle(
    new Request(`http://localhost/stores/${storeId}/locales`, {
      method,
      headers: {
        origin,
        ...(method === "OPTIONS" && {
          "access-control-request-method": "GET",
        }),
      },
    }),
  );

const allowedOrigin = async (storeId: string, host: string) =>
  (await publicCall(storeId, `https://${host}`)).headers.get(
    "access-control-allow-origin",
  );

const rowOf = async (storeId: string, host: string) => {
  const [row] = await testDb.db
    .select({ verifiedAt: storeSiteTable.verifiedAt })
    .from(storeSiteTable)
    .where(
      and(eq(storeSiteTable.storeId, storeId), eq(storeSiteTable.host, host)),
    );
  return row;
};

const publish = (proof: { name: string; value: string } | null) => {
  expectDefined(proof);
  published.set(proof.name, ["v=spf1 -all", proof.value]);
};

describe.concurrent("Merchant sites", () => {
  test("answers CORS for a site only once its TXT record proves it", async () => {
    const { shop, stores } = await merchant();
    const host = site();

    const added = await stores({ storeId: shop.id }).patch({
      sites: { add: [host] },
    });
    expect(added.error).toBeNull();
    const [pending] = added.data?.sites ?? [];
    expect(pending).toEqual({
      host,
      verified: false,
      proof: {
        name: `_rechop.${host}`,
        value: expect.stringMatching(PROOF_VALUE),
      },
    });
    expect(await rowOf(shop.id, host)).toEqual({ verifiedAt: null });
    expect(await allowedOrigin(shop.id, host)).toBeNull();

    const refused = await stores({ storeId: shop.id })
      .sites({ host })
      .verify.post();
    expect(refused.error).toMatchObject({
      status: 422,
      value: { code: "SITE_NOT_PROVEN", proof: pending?.proof },
    });

    publish(pending?.proof ?? null);
    const proven = await stores({ storeId: shop.id })
      .sites({ host })
      .verify.post();
    expect(proven.error).toBeNull();
    expect(proven.data?.sites).toEqual([{ host, verified: true, proof: null }]);
    expect((await rowOf(shop.id, host))?.verifiedAt).toBeInstanceOf(Date);

    const [read, preflight] = await Promise.all([
      publicCall(shop.id, `https://${host}`),
      publicCall(shop.id, `https://${host}`, "OPTIONS"),
    ]);
    expect(read.status).toBe(200);
    expect(read.headers.get("access-control-allow-origin")).toBe(
      `https://${host}`,
    );
    expect(read.headers.get("access-control-allow-credentials")).toBeNull();
    expect(read.headers.get("vary")).toContain("Origin");
    expect(preflight.status).toBe(204);
    expect(preflight.headers.get("access-control-allow-origin")).toBe(
      `https://${host}`,
    );

    const other = await merchant();
    const [otherStore, plainHttp] = await Promise.all([
      allowedOrigin(other.shop.id, host),
      publicCall(shop.id, `http://${host}`),
    ]);
    expect(otherStore).toBeNull();
    expect(plainHttp.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("keeps the platform's own CORS, with cookies", async () => {
    const { shop } = await merchant();
    const dashboard = new URL(env.DASHBOARD_URL).origin;
    const response = await publicCall(shop.id, dashboard);
    expect(response.headers.get("access-control-allow-origin")).toBe(dashboard);
    expect(response.headers.get("access-control-allow-credentials")).toBe(
      "true",
    );
  });

  test("refuses a platform, local or numeric domain, a port, and an eleventh site", async () => {
    const { shop, stores } = await merchant();
    const refused = [
      "localhost",
      "shop.localhost",
      "10.0.0.1",
      "com",
      "shop.example.com:8443",
    ];
    const { error } = await stores({ storeId: shop.id }).patch({
      sites: { add: refused },
    });
    expect(error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            { code: "SITE_NOT_ALLOWED", field: "sites", ids: refused },
          ],
        },
      },
    });

    const ten = Array.from({ length: 10 }, site);
    const filled = await stores({ storeId: shop.id }).patch({
      sites: { add: ten },
    });
    expect(filled.data?.sites).toHaveLength(10);
    const over = await stores({ storeId: shop.id }).patch({
      sites: { add: [site()] },
    });
    expect(over.error).toMatchObject({
      status: 409,
      value: { code: "STORE_SITE_LIMIT" },
    });
    const swapped = await stores({ storeId: shop.id }).patch({
      sites: { add: [site()], remove: [ten[0] as string] },
    });
    expect(swapped.data?.sites).toHaveLength(10);
  });

  test("gives a domain to the store that proves it last, even another merchant's", async () => {
    const [first, second] = await Promise.all([merchant(), merchant()]);
    const host = site();
    const prove = async ({ shop, stores }: typeof first) => {
      const { data } = await stores({ storeId: shop.id }).patch({
        sites: { add: [host] },
      });
      publish(data?.sites[0]?.proof ?? null);
      return await stores({ storeId: shop.id }).sites({ host }).verify.post();
    };
    expect((await prove(first)).data?.sites[0]?.verified).toBe(true);
    expect(await allowedOrigin(first.shop.id, host)).toBe(`https://${host}`);

    expect((await prove(second)).data?.sites[0]?.verified).toBe(true);
    const [lost, won, left] = await Promise.all([
      allowedOrigin(first.shop.id, host),
      allowedOrigin(second.shop.id, host),
      first.stores({ storeId: first.shop.id }).get(),
    ]);
    expect([lost, won]).toEqual([null, `https://${host}`]);
    expect(left.data?.sites).toEqual([]);
  });

  test("stops answering CORS for a site the merchant removes", async () => {
    const { shop, stores } = await merchant();
    const host = site();
    const { data } = await stores({ storeId: shop.id }).patch({
      sites: { add: [host] },
    });
    publish(data?.sites[0]?.proof ?? null);
    await stores({ storeId: shop.id }).sites({ host }).verify.post();
    expect(await allowedOrigin(shop.id, host)).toBe(`https://${host}`);

    const removed = await stores({ storeId: shop.id }).patch({
      sites: { remove: [host] },
    });
    expect(removed.data?.sites).toEqual([]);
    expect(await rowOf(shop.id, host)).toBeUndefined();
    expect(await allowedOrigin(shop.id, host)).toBeNull();
  });

  test("keeps a merchant's sites to its own members", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const host = site();
    const { data } = await mine.stores({ storeId: mine.shop.id }).patch({
      sites: { add: [host] },
    });
    publish(data?.sites[0]?.proof ?? null);
    const [unknown, foreign] = await Promise.all([
      mine
        .stores({ storeId: mine.shop.id })
        .sites({ host: site() })
        .verify.post(),
      theirs.stores({ storeId: mine.shop.id }).sites({ host }).verify.post(),
    ]);
    expect(unknown.error).toMatchObject({
      status: 404,
      value: { code: "SITE_NOT_FOUND" },
    });
    expect(foreign.error).toMatchObject({ status: 404 });
    expect(await rowOf(mine.shop.id, host)).toEqual({ verifiedAt: null });
  });

  test("proves nothing while public DNS cannot be read", async () => {
    const { shop, stores } = await merchant();
    const host = site();
    const { data } = await stores({ storeId: shop.id }).patch({
      sites: { add: [host] },
    });
    const proof = data?.sites[0]?.proof ?? null;
    expectDefined(proof);
    unreachable.add(proof.name);
    const { error } = await stores({ storeId: shop.id })
      .sites({ host })
      .verify.post();
    expect(error).toMatchObject({
      status: 503,
      value: { code: "DNS_UNAVAILABLE" },
    });
    expect(await rowOf(shop.id, host)).toEqual({ verifiedAt: null });
  });
});

afterAll(() => expectNoDrift(testDb));
