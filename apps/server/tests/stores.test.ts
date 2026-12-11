import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { localeRouter } from "@spice-world/server/modules/locales";
import { storeRouter } from "@spice-world/server/modules/stores";
import { corsPlugin } from "@spice-world/server/plugins/cors.plugin";
import { SQL } from "bun";
import { DrizzleQueryError, eq } from "drizzle-orm";
import { Elysia } from "elysia";

import { localeTable, storeDomainTable, storeTable } from "../drizzle/schema";
import { testDb } from "./setup";
import {
  createSessionCookie,
  expectDefined,
  expectNoDrift,
  LOCALE,
  randomLowerString,
} from "./utils/helper";
import { recordPurges } from "./utils/vercel";

const ENGLISH = "en" as const;

const member = { headers: { cookie: await createSessionCookie(testDb) } };
const { stores } = treaty(storeRouter, member);
const { locales } = treaty(localeRouter, member);
const anyone = treaty(storeRouter);
const cors = new Elysia().use(corsPlugin).use(storeRouter);

beforeAll(async () => {
  await testDb.db
    .insert(localeTable)
    .values({ code: ENGLISH, searchConfig: "english", enabled: true });
});

const domain = () => `shop-${randomLowerString(10)}.example.com`;

const createStore = async ({
  served = [LOCALE],
  defaultLocale = served[0] ?? LOCALE,
  domains = [domain()],
}: {
  served?: (typeof LOCALE | typeof ENGLISH)[];
  defaultLocale?: typeof LOCALE | typeof ENGLISH;
  domains?: string[];
} = {}) => {
  const handle = `shop-${randomLowerString(10)}`;
  const { data, error } = await stores.post({
    name: `Shop ${handle}`,
    handle,
    locales: served,
    defaultLocale,
    domains,
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const allowedOrigin = async (host: string) => {
  const response = await cors.handle(
    new Request(`http://localhost/stores/host/${host}`, {
      headers: { origin: `https://${host}` },
    }),
  );
  return response.headers.get("access-control-allow-origin");
};

describe.concurrent("Stores", () => {
  test("serves each domain the languages of its own store", async () => {
    const [french, bilingual] = await Promise.all([
      createStore(),
      createStore({ served: [LOCALE, ENGLISH], defaultLocale: ENGLISH }),
    ]);
    const [frenchHost] = french.domains;
    const [bilingualHost] = bilingual.domains;
    expectDefined(frenchHost);
    expectDefined(bilingualHost);

    const [first, second] = await Promise.all([
      anyone.stores.host({ host: frenchHost }).get(),
      anyone.stores.host({ host: bilingualHost }).get(),
    ]);
    expect(first.data).toEqual({
      id: french.id,
      name: french.name,
      locales: [{ code: LOCALE, isDefault: true }],
    });
    expect(second.data).toEqual({
      id: bilingual.id,
      name: bilingual.name,
      locales: [
        { code: ENGLISH, isDefault: true },
        { code: LOCALE, isDefault: false },
      ],
    });

    const [frenchOnly, englishToo] = await Promise.all([
      anyone.stores({ storeId: french.id }).products.get({
        query: { locale: ENGLISH },
      }),
      anyone.stores({ storeId: bilingual.id }).products.get({
        query: { locale: ENGLISH },
      }),
    ]);
    expect(frenchOnly.error).toMatchObject({
      status: 404,
      value: { code: "STORE_LOCALE_NOT_SERVED" },
    });
    expect(englishToo.error).toBeNull();
  });

  test("finds no store for an unknown domain", async () => {
    const { error } = await anyone.stores.host({ host: domain() }).get();
    expect(error).toMatchObject({
      status: 404,
      value: { code: "STORE_NOT_FOUND" },
    });
  });

  test("answers an unknown store with a problem, and an invalid id with a validation error", async () => {
    const [missing, invalid] = await Promise.all([
      anyone.stores({ storeId: Bun.randomUUIDv7() }).locales.get(),
      anyone.stores({ storeId: "not-a-store" }).locales.get(),
    ]);
    expect(missing.error).toMatchObject({
      status: 404,
      value: { code: "STORE_NOT_FOUND" },
    });
    expect(missing.response.headers.get("content-type")).toStartWith(
      "application/problem+json",
    );
    expect(invalid.error).toMatchObject({ status: 422 });
  });

  test("refuses to take offline a language a store serves", async () => {
    await createStore({ served: [LOCALE, ENGLISH] });
    const { error } = await locales({ code: ENGLISH }).patch({
      enabled: false,
    });
    expect(error).toMatchObject({
      status: 409,
      value: { code: "LOCALE_SERVED" },
    });
  });

  test("keeps the default language, unless another one becomes the default in the same call", async () => {
    const store = await createStore({ served: [LOCALE, ENGLISH] });
    const refused = await stores({ storeId: store.id }).patch({
      locales: { remove: [LOCALE] },
    });
    expect(refused.error).toMatchObject({
      status: 409,
      value: { code: "STORE_LOCALE_IS_DEFAULT" },
    });

    const { data, error } = await stores({ storeId: store.id }).patch({
      locales: { remove: [LOCALE] },
      defaultLocale: ENGLISH,
    });
    expect(error).toBeNull();
    expect(data?.locales).toEqual([{ code: ENGLISH, isDefault: true }]);
  });

  test("lists every language a store cannot serve at once", async () => {
    const store = await createStore();
    const { error } = await stores({ storeId: store.id }).patch({
      locales: { add: ["de"] },
      defaultLocale: "it",
    });
    expect(error).toMatchObject({
      status: 422,
      value: {
        code: "PATCH_REJECTED",
        details: {
          problems: [
            {
              field: "locales.add",
              code: "STORE_LOCALE_OFFLINE",
              locales: ["de"],
            },
            {
              field: "defaultLocale",
              code: "DEFAULT_LOCALE_NOT_SERVED",
              locales: ["it"],
            },
          ],
        },
      },
    });
  });

  test("changes nothing for an empty patch", async () => {
    const store = await createStore();
    const { result, stale, gone } = await recordPurges(() =>
      stores({ storeId: store.id }).patch({
        locales: { add: [LOCALE], remove: [] },
        domains: {},
      }),
    );
    expect(result.data).toEqual(store);
    expect([...stale, ...gone]).toEqual([]);
  });

  test("purges the store pages, and drops a language it stops serving", async () => {
    const store = await createStore({ served: [LOCALE, ENGLISH] });
    const [host] = store.domains;
    expectDefined(host);
    const { result, stale, gone } = await recordPurges(() =>
      stores({ storeId: store.id }).patch({ locales: { remove: [ENGLISH] } }),
    );
    expect(result.error).toBeNull();
    expect(stale).toEqual([`host:${host}`, `store:${store.id}`]);
    expect(gone).toEqual([`store:${store.id}:locale:${ENGLISH}`]);
  });

  test("trusts the origin of a domain while a store serves it", async () => {
    const store = await createStore({ domains: [] });
    const host = domain();
    expect(await allowedOrigin(host)).toBeNull();

    const added = await stores({ storeId: store.id }).patch({
      domains: { add: [host] },
    });
    expect(added.data?.domains).toEqual([host]);
    expect(await allowedOrigin(host)).toBe(`https://${host}`);

    const { result, gone } = await recordPurges(() =>
      stores({ storeId: store.id }).patch({ domains: { remove: [host] } }),
    );
    expect(result.data?.domains).toEqual([]);
    expect(gone).toEqual([`host:${host}`]);
    expect(await allowedOrigin(host)).toBeNull();
  });

  test("gives a domain to one store only", async () => {
    const first = await createStore();
    const [host] = first.domains;
    expectDefined(host);
    const second = await createStore({ domains: [] });
    const { error } = await stores({ storeId: second.id }).patch({
      domains: { add: [host] },
    });
    expect(error).toMatchObject({
      status: 409,
      value: { code: "STORE_DOMAIN_TAKEN" },
    });
  });

  test("refuses a domain written another way than browsers send it", async () => {
    const store = await createStore({ domains: [] });
    const host = domain();
    const [defaultPort, outOfRange, loopbackPort, address] = await Promise.all(
      [`${host}:443`, `${host}:65536`, "localhost:80", "1.2.3.4"].map((alias) =>
        stores({ storeId: store.id }).patch({ domains: { add: [alias] } }),
      ),
    );
    expect(defaultPort?.error).toMatchObject({ status: 422 });
    expect(outOfRange?.error).toMatchObject({ status: 422 });
    expect(loopbackPort?.error).toMatchObject({ status: 422 });
    expect(address?.error).toMatchObject({ status: 422 });
    const created = await stores.post({
      name: "Aliased",
      handle: `shop-${randomLowerString(10)}`,
      locales: [LOCALE],
      defaultLocale: LOCALE,
      domains: [`${host}:443`],
    });
    expect(created.error).toMatchObject({ status: 422 });
    const { data } = await stores({ storeId: store.id }).get();
    expect(data?.domains).toEqual([]);
  });

  test("keeps a domain canonical in the database too, for writes outside the API", async () => {
    const store = await createStore({ domains: [] });
    const [row] = await testDb.db
      .select({ organizationId: storeTable.organizationId })
      .from(storeTable)
      .where(eq(storeTable.id, store.id));
    expectDefined(row);
    const { organizationId } = row;
    const host = domain();
    const violation = async (alias: string) => {
      try {
        await testDb.db
          .insert(storeDomainTable)
          .values({ host: alias, storeId: store.id, organizationId });
      } catch (error) {
        return error instanceof DrizzleQueryError &&
          error.cause instanceof SQL.PostgresError
          ? error.cause.constraint
          : error;
      }
      return "inserted";
    };
    expect(
      await Promise.all(
        [
          `${host}:443`,
          "localhost:80",
          "1.2.3.004",
          "0x7f000001",
          `${host}:0443`,
          `${host}:65536`,
        ].map(violation),
      ),
    ).toEqual([
      "StoreDomain_host_canonical",
      "StoreDomain_host_canonical",
      "StoreDomain_host_canonical",
      "StoreDomain_host_canonical",
      "StoreDomain_host_check",
      "StoreDomain_host_check",
    ]);
    const kept = [`${host}:8443`, "localhost:443", "127.0.0.1:4174"];
    await testDb.db.insert(storeDomainTable).values(
      kept.map((canonical) => ({
        host: canonical,
        storeId: store.id,
        organizationId,
      })),
    );
    const { data } = await stores({ storeId: store.id }).get();
    expect(data?.domains.toSorted()).toEqual(kept.toSorted());
  });

  test("serves at most ten domains a store, and swaps one in the same call", async () => {
    const hosts = Array.from({ length: 10 }, domain);
    const store = await createStore({ domains: hosts });
    const extra = domain();
    const full = await stores({ storeId: store.id }).patch({
      domains: { add: [extra] },
    });
    expect(full.error).toMatchObject({
      status: 409,
      value: { code: "STORE_DOMAINS_FULL" },
    });
    expect(await allowedOrigin(extra)).toBeNull();
    const [first] = hosts;
    expectDefined(first);
    const { data, error } = await stores({ storeId: store.id }).patch({
      domains: { add: [extra], remove: [first] },
    });
    expect(error).toBeNull();
    expect(data?.domains).toHaveLength(10);
    expect(data?.domains).toContain(extra);
    expect(data?.domains).not.toContain(first);
  });

  test("refuses a handle another store uses or that names a platform host", async () => {
    const store = await createStore();
    const [taken, reserved] = await Promise.all([
      stores.post({
        name: "Copy",
        handle: store.handle,
        locales: [LOCALE],
        defaultLocale: LOCALE,
      }),
      stores.post({
        name: "Api",
        handle: "api",
        locales: [LOCALE],
        defaultLocale: LOCALE,
      }),
    ]);
    expect(taken.error).toMatchObject({
      status: 409,
      value: { code: "STORE_HANDLE_TAKEN" },
    });
    expect(reserved.error).toMatchObject({
      status: 422,
      value: { code: "STORE_HANDLE_RESERVED" },
    });
  });

  test("keeps each organization's stores to its members", async () => {
    const store = await createStore();
    const outsider = treaty(storeRouter, {
      headers: { cookie: await createSessionCookie(testDb) },
    });
    const customer = treaty(storeRouter, {
      headers: { cookie: await createSessionCookie(testDb, "customer") },
    });
    const [read, patched, listed, refused] = await Promise.all([
      outsider.stores({ storeId: store.id }).get(),
      outsider.stores({ storeId: store.id }).patch({ name: "taken over" }),
      outsider.stores.get(),
      customer.stores.get(),
    ]);
    expect(read.error).toMatchObject({
      status: 404,
      value: { code: "STORE_NOT_FOUND" },
    });
    expect(patched.error).toMatchObject({
      status: 404,
      value: { code: "STORE_NOT_FOUND" },
    });
    expect(listed.data).toEqual([]);
    expect(refused.error).toMatchObject({ status: 403 });
  });
});

afterAll(() => expectNoDrift(testDb));
