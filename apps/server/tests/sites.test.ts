import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { DOH_URL } from "@rechop/server/lib/dns";
import { env } from "@rechop/server/lib/env";
import { cartRouter } from "@rechop/server/modules/carts";
import { storeRouter } from "@rechop/server/modules/stores";
import { corsPlugin } from "@rechop/server/plugins/cors.plugin";
import { and, eq, isNotNull } from "drizzle-orm";
import { Elysia } from "elysia";

import { storeSiteTable } from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import {
  createMember,
  createShop,
  expectDefined,
  expectNoDrift,
  randomLowerString,
} from "./utils/helper";
import { serveDomains } from "./utils/stores";

const PROOF_VALUE = /^rechop-verify=[0-9a-f]{64}$/u;
const SERVFAIL = 2;
const NXDOMAIN = 3;
const TXT = 16;
const TXT_CHUNK = 40;

const published = new Map<string, string[]>();
const unreachable = new Set<string>();

const answer = (name: string) => {
  if (unreachable.has(name)) {
    return { Status: SERVFAIL };
  }
  const records = published.get(name);
  return records
    ? {
        Status: 0,
        Answer: records.map((record) => ({
          type: TXT,
          data: `"${record.slice(0, TXT_CHUNK)}" "${record.slice(TXT_CHUNK)}"`,
        })),
      }
    : { Status: NXDOMAIN };
};

const realFetch = globalThis.fetch;

beforeAll(() => {
  globalThis.fetch = Object.assign(
    (input: Parameters<typeof fetch>[0], init?: BunFetchRequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      return `${url.origin}${url.pathname}` === DOH_URL
        ? Promise.resolve(
            Response.json(answer(url.searchParams.get("name") ?? "")),
          )
        : realFetch(input, init);
    },
    realFetch,
  );
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

const api = new Elysia().use(corsPlugin).use(storeRouter).use(cartRouter);

const merchant = async () => {
  const { cookie } = await createMember(testDb);
  const shop = await createShop(cookie);
  return { shop, stores: treaty(storeRouter, { headers: { cookie } }).stores };
};

type Merchant = Awaited<ReturnType<typeof merchant>>;

const site = () => `shop-${randomLowerString(10)}.example.com`;

const call = (path: string, origin: string, method = "GET") =>
  api.handle(
    new Request(`http://localhost${path}`, {
      method,
      headers: {
        origin,
        ...(method === "OPTIONS" && { "access-control-request-method": "GET" }),
      },
    }),
  );

const allowedOrigin = async (storeId: string, host: string) =>
  (await call(`/stores/${storeId}/locales`, `https://${host}`)).headers.get(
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

const publish = (proof: { name: string; value: string } | null | undefined) => {
  expectDefined(proof);
  published.set(proof.name, [
    ...(published.get(proof.name) ?? ["v=spf1 -all"]),
    proof.value,
  ]);
};

const claim = async ({ shop, stores }: Merchant, host: string) => {
  const { data, error } = await stores({ storeId: shop.id }).patch(
    {
      sites: { add: [host] },
    },
    { headers: { "x-version": shop.version } },
  );
  expect(error).toBeNull();
  return data?.sites.find((listed) => listed.host === host)?.proof;
};

const verify = ({ shop, stores }: Merchant, host: string) =>
  stores({ storeId: shop.id }).sites({ host }).verify.post();

describe.concurrent("Merchant sites", () => {
  test("answers CORS for a site only once its TXT record proves it", async () => {
    const owner = await merchant();
    const { shop } = owner;
    const host = site();

    const proof = await claim(owner, host);
    expect(proof).toEqual({
      name: `_rechop.${host}`,
      value: expect.stringMatching(PROOF_VALUE),
    });
    expect(await rowOf(shop.id, host)).toEqual({ verifiedAt: null });
    expect(await allowedOrigin(shop.id, host)).toBeNull();

    const refused = await verify(owner, host);
    expect(refused.error).toMatchObject({
      status: 422,
      value: { code: "SITE_NOT_PROVEN", proof },
    });
    expect(await rowOf(shop.id, host)).toEqual({ verifiedAt: null });

    publish(proof);
    const proven = await verify(owner, host);
    expect(proven.error).toBeNull();
    expect(proven.data?.sites).toEqual([{ host, verified: true, proof: null }]);
    expect((await rowOf(shop.id, host))?.verifiedAt).toBeInstanceOf(Date);

    const origin = `https://${host}`;
    const [read, admin, preflight, plainHttp, quote] = await Promise.all([
      call(`/stores/${shop.id}/products/count`, origin),
      call(`/stores/${shop.id}`, origin),
      call(`/stores/${shop.id}/locales`, origin, "OPTIONS"),
      call(`/stores/${shop.id}/locales`, `http://${host}`),
      api.handle(
        new Request(`http://localhost/stores/${shop.id}/cart/quote?locale=fr`, {
          method: "POST",
          headers: { origin, "content-type": "application/json" },
          body: JSON.stringify({
            items: [{ variantId: crypto.randomUUID(), quantity: 1 }],
          }),
        }),
      ),
    ]);
    expect(read.status).toBe(200);
    expect(read.headers.get("access-control-allow-origin")).toBe(origin);
    expect(read.headers.get("access-control-allow-credentials")).toBeNull();
    expect(read.headers.get("vary")).toContain("Origin");
    expect(quote.status).not.toBe(422);
    for (const closed of [admin, preflight, plainHttp, quote]) {
      expect(closed.headers.get("access-control-allow-origin")).toBeNull();
    }

    const other = await merchant();
    expect(await allowedOrigin(other.shop.id, host)).toBeNull();
  });

  test("keeps the platform's own CORS, with cookies", async () => {
    const { shop } = await merchant();
    const dashboard = new URL(env.DASHBOARD_URL).origin;
    const response = await call(`/stores/${shop.id}/locales`, dashboard);
    expect(response.headers.get("access-control-allow-origin")).toBe(dashboard);
    expect(response.headers.get("access-control-allow-credentials")).toBe(
      "true",
    );
  });

  test("refuses a served, local or numeric domain, a port, a name too long to prove, and an eleventh site", async () => {
    const { shop, stores } = await merchant();
    const served = site();
    await serveDomains(testDb, spiceWorldStoreId, { add: [served] });
    const tooLong = `${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}.${"d".repeat(52)}.com`;
    const refused = [
      served,
      "localhost",
      "shop.localhost",
      "10.0.0.1",
      "com",
      "shop.example.com:8443",
      tooLong,
    ];
    const { error } = await stores({ storeId: shop.id }).patch(
      {
        sites: { add: refused },
      },
      { headers: { "x-version": shop.version } },
    );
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
    const filled = await stores({ storeId: shop.id }).patch(
      {
        sites: { add: ten },
      },
      { headers: { "x-version": shop.version } },
    );
    expectDefined(filled.data);
    expect(filled.data.sites).toHaveLength(10);
    const over = await stores({ storeId: shop.id }).patch(
      {
        sites: { add: [site()] },
      },
      { headers: { "x-version": filled.data.version } },
    );
    expect(over.error).toMatchObject({
      status: 409,
      value: { code: "STORE_SITE_LIMIT" },
    });
    const swapped = await stores({ storeId: shop.id }).patch(
      {
        sites: { add: [site()], remove: [ten[0] as string] },
      },
      { headers: { "x-version": filled.data.version } },
    );
    expect(swapped.data?.sites).toHaveLength(10);
  });

  test("gives a domain to the store that proves it last, even another merchant's", async () => {
    const [first, second] = await Promise.all([merchant(), merchant()]);
    const host = site();
    publish(await claim(first, host));
    expect((await verify(first, host)).data?.sites[0]?.verified).toBe(true);
    expect(await allowedOrigin(first.shop.id, host)).toBe(`https://${host}`);

    publish(await claim(second, host));
    expect((await verify(second, host)).data?.sites[0]?.verified).toBe(true);
    const [lost, won, left] = await Promise.all([
      allowedOrigin(first.shop.id, host),
      allowedOrigin(second.shop.id, host),
      first.stores({ storeId: first.shop.id }).get(),
    ]);
    expect([lost, won]).toEqual([null, `https://${host}`]);
    expect(left.data?.sites).toEqual([]);
  });

  test("leaves one store holding a domain two stores prove at once", async () => {
    const [first, second] = await Promise.all([merchant(), merchant()]);
    const host = site();
    publish(await claim(first, host));
    publish(await claim(second, host));
    const results = await Promise.all([
      verify(first, host),
      verify(second, host),
    ]);
    for (const { status, error } of results) {
      expect(status === 200 ? error : error?.value).toEqual(
        status === 200 ? null : expect.objectContaining({ code: "SITE_TAKEN" }),
      );
    }
    const holders = await testDb.db
      .select({ storeId: storeSiteTable.storeId })
      .from(storeSiteTable)
      .where(
        and(
          eq(storeSiteTable.host, host),
          isNotNull(storeSiteTable.verifiedAt),
        ),
      );
    expect(holders).toHaveLength(1);
  });

  test("answers both verifications of one site sent at once with the proven site", async () => {
    const owner = await merchant();
    const host = site();
    publish(await claim(owner, host));
    const results = await Promise.all([
      verify(owner, host),
      verify(owner, host),
    ]);
    expect(results.map(({ error }) => error)).toEqual([null, null]);
    expect(results.map(({ data }) => data?.sites)).toEqual([
      [{ host, verified: true, proof: null }],
      [{ host, verified: true, proof: null }],
    ]);
  });

  test("stops answering CORS for a site the merchant removes", async () => {
    const owner = await merchant();
    const host = site();
    publish(await claim(owner, host));
    await verify(owner, host);
    expect(await allowedOrigin(owner.shop.id, host)).toBe(`https://${host}`);

    const { data: claimed } = await owner
      .stores({ storeId: owner.shop.id })
      .get();
    expectDefined(claimed);
    const removed = await owner
      .stores({ storeId: owner.shop.id })
      .patch(
        { sites: { remove: [host] } },
        { headers: { "x-version": claimed.version } },
      );
    expect(removed.data?.sites).toEqual([]);
    expect(await rowOf(owner.shop.id, host)).toBeUndefined();
    expect(await allowedOrigin(owner.shop.id, host)).toBeNull();
  });

  test("keeps a merchant's sites to its own members", async () => {
    const [mine, theirs] = await Promise.all([merchant(), merchant()]);
    const host = site();
    publish(await claim(mine, host));
    const [unknown, foreign] = await Promise.all([
      verify(mine, site()),
      theirs.stores({ storeId: mine.shop.id }).sites({ host }).verify.post(),
    ]);
    expect(unknown.error).toMatchObject({
      status: 404,
      value: { code: "SITE_NOT_FOUND" },
    });
    expect(foreign.error).toMatchObject({ status: 404 });
    expect(await rowOf(mine.shop.id, host)).toEqual({ verifiedAt: null });
  });

  test("proves nothing while public DNS fails", async () => {
    const owner = await merchant();
    const host = site();
    const proof = await claim(owner, host);
    expectDefined(proof);
    publish(proof);
    unreachable.add(proof.name);
    const { error } = await verify(owner, host);
    expect(error).toMatchObject({
      status: 503,
      value: { code: "DNS_UNAVAILABLE" },
    });
    expect(await rowOf(owner.shop.id, host)).toEqual({ verifiedAt: null });
  });
});

afterAll(() => expectNoDrift(testDb));
