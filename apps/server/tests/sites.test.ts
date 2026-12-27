import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { DOH_URL } from "@rechop/server/lib/dns";
import { customerAccountRouter } from "@rechop/server/modules/customer-accounts";
import { storeRouter } from "@rechop/server/modules/stores";
import { and, eq, isNotNull } from "drizzle-orm";

import { storeSiteTable } from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import { customerEmail, visitorOn } from "./utils/customers";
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
const EIGHT_DAYS_MS = 8 * 24 * 60 * 60 * 1000;
const FIFTEEN_DAYS_MS = 15 * 24 * 60 * 60 * 1000;
const TXT = 16;
const TXT_CHUNK = 40;

const published = new Map<string, string[]>();
const unreachable = new Set<string>();
const slow = new Map<string, { asked: () => void; until: Promise<void> }>();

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
    async (input: Parameters<typeof fetch>[0], init?: BunFetchRequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input));
      if (`${url.origin}${url.pathname}` !== DOH_URL) {
        return realFetch(input, init);
      }
      const name = url.searchParams.get("name") ?? "";
      const held = slow.get(name);
      held?.asked();
      await held?.until;
      return Response.json(answer(name));
    },
    realFetch,
  );
});

afterAll(() => {
  globalThis.fetch = realFetch;
});

const merchant = async () => {
  const { cookie } = await createMember(testDb);
  const shop = await createShop(cookie);
  return { shop, stores: treaty(storeRouter, { headers: { cookie } }).stores };
};

type Merchant = Awaited<ReturnType<typeof merchant>>;

const site = () => `shop-${randomLowerString(10)}.example.com`;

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
  test("proves a site only once its TXT record is there", async () => {
    const owner = await merchant();
    const { shop } = owner;
    const host = site();

    const proof = await claim(owner, host);
    expect(proof).toEqual({
      name: `_rechop.${host}`,
      value: expect.stringMatching(PROOF_VALUE),
    });
    expect(await rowOf(shop.id, host)).toEqual({ verifiedAt: null });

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

    publish(await claim(second, host));
    expect((await verify(second, host)).data?.sites[0]?.verified).toBe(true);
    const left = await first.stores({ storeId: first.shop.id }).get();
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

  test("forgets the proof of a site the merchant removes", async () => {
    const owner = await merchant();
    const host = site();
    publish(await claim(owner, host));
    await verify(owner, host);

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

  const provenSite = async () => {
    const owner = await merchant();
    const { shop } = owner;
    const host = site();
    const proof = await claim(owner, host);
    expectDefined(proof);
    publish(proof);
    await verify(owner, host);
    const where = and(
      eq(storeSiteTable.storeId, shop.id),
      eq(storeSiteTable.host, host),
    );
    const longAgo = new Date(Date.now() - EIGHT_DAYS_MS);
    return {
      host,
      longAgo,
      owner,
      proof,
      shop,
      aWeekLater: () =>
        testDb.db
          .update(storeSiteTable)
          .set({ checkedAt: longAgo })
          .where(where),
      twoWeeksLater: () =>
        testDb.db
          .update(storeSiteTable)
          .set({ checkedAt: new Date(Date.now() - FIFTEEN_DAYS_MS) })
          .where(where),
      read: async () => {
        const [row] = await testDb.db
          .select({
            checkedAt: storeSiteTable.checkedAt,
            verifiedAt: storeSiteTable.verifiedAt,
          })
          .from(storeSiteTable)
          .where(where);
        return row;
      },
    };
  };

  const askCodeFrom = ({
    host,
    shop,
  }: {
    host: string;
    shop: { id: string };
  }) =>
    treaty(customerAccountRouter, {
      headers: { origin: `https://${host}` },
    })
      .stores({ storeId: shop.id })
      .account.codes.post({ email: customerEmail() });

  test("reads a proof again a week later, when a customer signs in from the site", async () => {
    const proven = await provenSite();
    const { aWeekLater, host, longAgo, owner, proof, read, shop } = proven;

    await aWeekLater();
    expect((await askCodeFrom(proven)).status).toBe(201);
    const stillThere = await read();
    expect(stillThere?.checkedAt?.getTime()).toBeGreaterThan(longAgo.getTime());
    expect(stillThere?.verifiedAt).toBeInstanceOf(Date);

    await aWeekLater();
    published.delete(proof.name);
    const gone = await askCodeFrom(proven);
    expect(gone.error).toMatchObject({
      status: 403,
      value: { code: "ORIGIN_NOT_ALLOWED" },
    });
    expect(await read()).toEqual({ checkedAt: null, verifiedAt: null });
    const { data } = await owner.stores({ storeId: shop.id }).get();
    expect(data?.sites).toEqual([{ host, verified: false, proof }]);
  });

  test("keeps a proof while public DNS fails, and asks again only a minute later", async () => {
    const proven = await provenSite();
    const { aWeekLater, longAgo, proof, read } = proven;
    const untouched = { checkedAt: longAgo, verifiedAt: expect.any(Date) };
    await aWeekLater();
    unreachable.add(proof.name);
    expect((await askCodeFrom(proven)).status).toBe(201);
    expect(await read()).toEqual(untouched);

    unreachable.delete(proof.name);
    published.delete(proof.name);
    expect((await askCodeFrom(proven)).status).toBe(201);
    expect(await read()).toEqual(untouched);
  });

  test("refuses a site whose proof public DNS cannot read two weeks after its last read, and keeps the proof for the next answer", async () => {
    const proven = await provenSite();
    const { proof, read, twoWeeksLater } = proven;
    await twoWeeksLater();
    const kept = await read();
    unreachable.add(proof.name);
    const refused = await askCodeFrom(proven);
    unreachable.delete(proof.name);
    expect(refused.error).toMatchObject({
      status: 403,
      value: { code: "ORIGIN_NOT_ALLOWED" },
    });
    expect(kept?.verifiedAt).toBeInstanceOf(Date);
    expect(await read()).toEqual(kept);
  });

  test("refuses a request whose site was removed while public DNS was read, and lets two that read it at once both pass", async () => {
    const proven = await provenSite();
    const { aWeekLater, longAgo, proof, read } = proven;
    const twice = Promise.withResolvers<void>();
    const both = Promise.withResolvers<void>();
    let asked = 0;
    slow.set(proof.name, {
      asked: () => {
        asked += 1;
        if (asked === 2) {
          twice.resolve();
        }
      },
      until: both.promise,
    });
    await aWeekLater();
    const together = [askCodeFrom(proven), askCodeFrom(proven)];
    await twice.promise;
    both.resolve();
    const answers = await Promise.all(together);
    expect(answers.map(({ status }) => status)).toEqual([201, 201]);
    expect((await read())?.checkedAt?.getTime()).toBeGreaterThan(
      longAgo.getTime(),
    );

    const removedMeanwhile = async (dns: "answers" | "fails") => {
      const gone = dns === "answers" ? proven : await provenSite();
      const reached = Promise.withResolvers<void>();
      const answered = Promise.withResolvers<void>();
      slow.set(gone.proof.name, {
        asked: reached.resolve,
        until: answered.promise,
      });
      await gone.aWeekLater();
      const asking = askCodeFrom(gone);
      await reached.promise;
      slow.delete(gone.proof.name);
      const kept = gone.owner.stores({ storeId: gone.shop.id });
      const { data: claimed } = await kept.get();
      expectDefined(claimed);
      const removed = await kept.patch(
        { sites: { remove: [gone.host] } },
        { headers: { "x-version": claimed.version } },
      );
      expect(removed.data?.sites).toEqual([]);
      if (dns === "fails") {
        unreachable.add(gone.proof.name);
      }
      answered.resolve();
      expect((await asking).error).toMatchObject({
        status: 403,
        value: { code: "ORIGIN_NOT_ALLOWED" },
      });
      expect(await gone.read()).toBeUndefined();
    };
    await removedMeanwhile("answers");
    await removedMeanwhile("fails");
  });

  test("keeps a request whose own read of public DNS missed, or could not read, a record another request found and renewed meanwhile", async () => {
    const crossed = async (second: "absent" | "silent") => {
      const proven = await provenSite();
      const { aWeekLater, proof, read, twoWeeksLater } = proven;
      const held = () => {
        const asked = Promise.withResolvers<void>();
        const answered = Promise.withResolvers<void>();
        slow.set(proof.name, { asked: asked.resolve, until: answered.promise });
        return { asked: asked.promise, answer: answered.resolve };
      };
      await (second === "silent" ? twoWeeksLater() : aWeekLater());
      const before = (await read())?.checkedAt;
      expectDefined(before);
      const first = held();
      const renewing = askCodeFrom(proven);
      await first.asked;
      const later = held();
      const missing = askCodeFrom(proven);
      await later.asked;
      slow.delete(proof.name);
      first.answer();
      expect((await renewing).status).toBe(201);
      if (second === "silent") {
        unreachable.add(proof.name);
      } else {
        published.delete(proof.name);
      }
      later.answer();
      expect((await missing).status).toBe(201);
      const kept = await read();
      expect(kept?.verifiedAt).toBeInstanceOf(Date);
      expect(kept?.checkedAt?.getTime()).toBeGreaterThan(before.getTime());
    };
    await crossed("absent");
    await crossed("silent");
  });

  test("reads it again for a customer already signed in: their token stops with the proof, never with a DNS failure", async () => {
    const [{ aWeekLater, host, longAgo, proof, read, shop }, down] =
      await Promise.all([provenSite(), provenSite()]);
    const visitor = visitorOn(`https://${host}`, shop.id);
    const kept = visitorOn(`https://${down.host}`, down.shop.id);
    await Promise.all([visitor.signUp(), kept.signUp()]);
    const relayed = visitorOn(null, shop.id);
    const { token } = await visitor.enterByCode();
    relayed.carry(token);

    await aWeekLater();
    expect((await visitor.account.get()).status).toBe(200);
    expect((await read())?.checkedAt?.getTime()).toBeGreaterThan(
      longAgo.getTime(),
    );

    await down.aWeekLater();
    unreachable.add(down.proof.name);
    expect((await kept.orders.get({ query: {} })).status).toBe(200);
    expect(await down.read()).toEqual({
      checkedAt: down.longAgo,
      verifiedAt: expect.any(Date),
    });
    unreachable.delete(down.proof.name);

    await aWeekLater();
    published.delete(proof.name);
    const refused = await visitor.orders.get({ query: {} });
    expect(refused.error).toMatchObject({
      status: 401,
      value: { code: "SESSION_REQUIRED" },
    });
    expect(await read()).toEqual({ checkedAt: null, verifiedAt: null });
    expect((await relayed.account.get()).status).toBe(401);
  });
});

afterAll(() => expectNoDrift(testDb));
