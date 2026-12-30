import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { authIssuer, env } from "@rechop/server/lib/env";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { localeRouter } from "@rechop/server/modules/locales";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { storeRouter } from "@rechop/server/modules/stores";
import { auth } from "@rechop/server/plugins/auth.plugin";
import { corsPlugin } from "@rechop/server/plugins/cors.plugin";
import { SQL } from "bun";
import { DrizzleQueryError, eq } from "drizzle-orm";
import { Elysia } from "elysia";

import { localeTable, storeLocaleTable, storeTable } from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import {
  createMember,
  createSession,
  createSessionCookie,
  expectDefined,
  expectNoDrift,
  LOCALE,
  randomLowerString,
  shopOrigin,
} from "./utils/helper";
import { recordPurges } from "./utils/storefront";
import { serveDomains } from "./utils/stores";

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
    currency: "EUR",
  });
  expect(error).toBeNull();
  expectDefined(data);
  await serveDomains(testDb, data.id, { add: domains });
  return { ...data, domains: domains.toSorted() };
};

const issuerOn = async (host: string) => {
  const response = await auth.handler(
    new Request(`${originOf(host)}/api/auth/.well-known/openid-configuration`),
  );
  return ((await response.json()) as { issuer: string }).issuer;
};

const violation = async (write: () => Promise<unknown>) => {
  try {
    await write();
  } catch (error) {
    const cause = error instanceof DrizzleQueryError ? error.cause : error;
    return cause instanceof SQL.PostgresError ? cause.constraint : error;
  }
  return "written";
};

describe.concurrent("Stores", () => {
  test("serves each domain the languages of its own store", async () => {
    const [french, bilingual] = await Promise.all([
      createStore(),
      createStore({ served: [ENGLISH, LOCALE], defaultLocale: LOCALE }),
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
      contactEmail: null,
      currency: "EUR",
      locales: [{ code: LOCALE, isDefault: true }],
      shipping: [],
      freeShippingFrom: 5000,
      googleSignIn: true,
      mcpUrl: `https://${frenchHost}/shop/mcp`,
    });
    expect(second.data).toEqual({
      id: bilingual.id,
      name: bilingual.name,
      contactEmail: null,
      currency: "EUR",
      locales: [
        { code: LOCALE, isDefault: true },
        { code: ENGLISH, isDefault: false },
      ],
      shipping: [],
      freeShippingFrom: 5000,
      googleSignIn: true,
      mcpUrl: `https://${bilingualHost}/shop/mcp`,
    });

    const { data: profile } = await anyone
      .stores({ storeId: bilingual.id })
      .profile.get();
    expect(profile).toEqual(second.data);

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

  test("gives the shop's MCP server on the domain added last, and none without a domain", async () => {
    const store = await createStore({ domains: [] });
    const { profile } = anyone.stores({ storeId: store.id });
    expect((await profile.get()).data?.mcpUrl).toBeNull();

    const [first, second] = [domain(), domain()];
    await serveDomains(testDb, store.id, { add: [first] });
    expect((await profile.get()).data?.mcpUrl).toBe(
      `https://${first}/shop/mcp`,
    );
    await serveDomains(testDb, store.id, { add: [second] });
    const [byId, byFirst] = await Promise.all([
      profile.get(),
      anyone.stores.host({ host: first }).get(),
    ]);
    expect(byId.data?.mcpUrl).toBe(`https://${second}/shop/mcp`);
    expect(byFirst.data?.mcpUrl).toBe(`https://${second}/shop/mcp`);

    await serveDomains(testDb, store.id, { remove: [second] });
    expect((await profile.get()).data?.mcpUrl).toBe(
      `https://${first}/shop/mcp`,
    );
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
      anyone.stores({ storeId: Bun.randomUUIDv7() }).profile.get(),
      anyone.stores({ storeId: "not-a-store" }).profile.get(),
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
    const refused = await stores({ storeId: store.id }).patch(
      {
        locales: { remove: [LOCALE] },
      },
      { headers: { "x-version": store.version } },
    );
    expect(refused.error).toMatchObject({
      status: 409,
      value: { code: "STORE_LOCALE_IS_DEFAULT" },
    });

    const { data, error } = await stores({ storeId: store.id }).patch(
      {
        locales: { remove: [LOCALE] },
        defaultLocale: ENGLISH,
      },
      { headers: { "x-version": store.version } },
    );
    expect(error).toBeNull();
    expect(data?.locales).toEqual([{ code: ENGLISH, isDefault: true }]);
  });

  test("lists every language a store cannot serve at once", async () => {
    const store = await createStore();
    const { error } = await stores({ storeId: store.id }).patch(
      {
        locales: { add: ["de"] },
        defaultLocale: "it",
      },
      { headers: { "x-version": store.version } },
    );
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
    const { result, stale, gone, hosts } = await recordPurges(() =>
      stores({ storeId: store.id }).patch(
        {
          locales: { add: [LOCALE], remove: [] },
        },
        { headers: { "x-version": store.version } },
      ),
    );
    expect(result.data).toEqual(store);
    expect([...stale, ...gone, ...hosts]).toEqual([]);
  });

  test("writes a store under the version it was read at, and keeps it when nothing changes", async () => {
    const store = await createStore();
    const at = (version: number) => ({ headers: { "x-version": version } });
    const renamed = await stores({ storeId: store.id }).patch(
      { name: `${store.name} renamed` },
      at(store.version),
    );
    expect(renamed.error).toBeNull();
    expectDefined(renamed.data);
    expect(renamed.data.version).toBe(store.version + 1);

    const same = await stores({ storeId: store.id }).patch(
      {
        name: renamed.data.name,
        locales: { add: [LOCALE] },
        products: {},
        sites: { remove: [domain()] },
      },
      at(renamed.data.version),
    );
    expect(same.error).toBeNull();
    expect(same.data).toEqual(renamed.data);

    const stale = await stores({ storeId: store.id }).patch(
      { name: "written over" },
      at(store.version),
    );
    expect(stale.error).toMatchObject({
      status: 409,
      value: { code: "VERSION_CONFLICT", version: renamed.data.version },
    });

    const site = domain();
    const raced = await Promise.all([
      stores({ storeId: store.id }).patch(
        { sites: { add: [site] } },
        at(renamed.data.version),
      ),
      stores({ storeId: store.id }).patch(
        { name: "second writer" },
        at(renamed.data.version),
      ),
    ]);
    expect(raced.map(({ status }) => status).toSorted()).toEqual([200, 409]);
    const { data: read } = await stores({ storeId: store.id }).get();
    expect(read?.version).toBe(renamed.data.version + 1);
    expect(
      read?.name === "second writer" ||
        read?.sites.some(({ host }) => host === site),
    ).toBe(true);
    expect(
      read?.name === "second writer" &&
        read.sites.some(({ host }) => host === site),
    ).toBe(false);
  });

  test("keeps the address the store's customers reply to, without purging its pages", async () => {
    const store = await createStore();
    expect(store.contactEmail).toBeNull();
    const patch = (contactEmail: string | null, version: number) =>
      stores({ storeId: store.id }).patch(
        { contactEmail },
        { headers: { "x-version": version } },
      );
    const address = "hello@shop.example.com";

    const { result, stale, gone, hosts } = await recordPurges(() =>
      patch(address, store.version),
    );
    expect(result.error).toBeNull();
    expectDefined(result.data);
    expect(result.data).toEqual({
      ...store,
      contactEmail: address,
      updatedAt: result.data.updatedAt,
      version: store.version + 1,
    });
    expect([...stale, ...gone, ...hosts]).toEqual([]);

    const same = await patch(address, result.data.version);
    expect(same.data).toEqual(result.data);

    const late = await patch(null, store.version);
    expect(late.error).toMatchObject({
      status: 409,
      value: { code: "VERSION_CONFLICT" },
    });

    const refused = await Promise.all(
      ["hello", "a@b", "a@b.c", "Shop <a@b.com>", "a@b.com, c@d.com", ""].map(
        (wrong) => patch(wrong, result.data.version),
      ),
    );
    expect(refused.map(({ status }) => status)).toEqual(refused.map(() => 422));

    const removed = await patch(null, result.data.version);
    expect(removed.data?.contactEmail).toBeNull();
    const { data: read } = await stores({ storeId: store.id }).get();
    expect(read).toEqual(removed.data);
  });

  test("purges the store pages, and drops a language it stops serving", async () => {
    const store = await createStore({ served: [LOCALE, ENGLISH] });
    const [host] = store.domains;
    expectDefined(host);
    const { result, stale, gone, hosts } = await recordPurges(() =>
      stores({ storeId: store.id }).patch(
        { locales: { remove: [ENGLISH] } },
        { headers: { "x-version": store.version } },
      ),
    );
    expect(result.error).toBeNull();
    expect(hosts).toContain(`host:${host}`);
    expect(stale).toEqual([`store:${store.id}`]);
    expect(gone).toEqual([`store:${store.id}:locale:${ENGLISH}`]);
  });

  test("takes no domain from a merchant: only the platform writes them", async () => {
    const store = await createStore({ domains: [] });
    const host = domain();
    const [created, patched] = await Promise.all([
      stores.post({
        name: "Squatter",
        handle: `shop-${randomLowerString(10)}`,
        locales: [LOCALE],
        defaultLocale: LOCALE,
        domains: [host],
      } as never),
      stores({ storeId: store.id }).patch(
        {
          domains: { add: [host] },
        } as never,
        { headers: { "x-version": store.version } },
      ),
    ]);
    expect(created.error).toMatchObject({ status: 422 });
    expect(patched.error).toMatchObject({ status: 422 });
    const { error } = await anyone.stores.host({ host }).get();
    expect(error).toMatchObject({ status: 404 });
  });

  test("never lets Better Auth take the domain of a store as its own, served or not", async () => {
    const store = await createStore({ domains: [] });
    const host = domain();
    const platform = authIssuer(env.BETTER_AUTH_URL);
    expect(await issuerOn(host)).toBe(platform);

    await serveDomains(testDb, store.id, { add: [host] });
    expect(await anyone.stores.host({ host }).get()).toMatchObject({
      status: 200,
    });
    expect(await issuerOn(host)).toBe(platform);
  });

  test("answers CORS for the platform only: a storefront calls the API on its own domain", async () => {
    const { domains } = await createStore();
    const [host] = domains;
    expectDefined(host);
    const [platform, storefront] = await Promise.all(
      [new URL(env.DASHBOARD_URL).origin, originOf(host)].map((origin) =>
        cors.handle(
          new Request(`http://localhost/stores/host/${host}`, {
            headers: { origin },
          }),
        ),
      ),
    );
    expect(platform?.headers.get("access-control-allow-origin")).toBe(
      new URL(env.DASHBOARD_URL).origin,
    );
    expect(storefront?.headers.get("access-control-allow-origin")).toBeNull();
  });

  test("keeps a domain canonical in the database, for every writer", async () => {
    const store = await createStore({ domains: [] });
    const host = domain();
    const labels = `${"a".repeat(63)}.${"b".repeat(63)}.${"c".repeat(63)}`;
    const longest = `${labels}.${"d".repeat(59)}`;
    expect(
      await Promise.all(
        [
          `${host}:443`,
          "localhost:80",
          "1.2.3.004",
          "0x7f000001",
          `${host}:0443`,
          `${host}:65536`,
          `${longest}d`,
        ].map((alias) =>
          violation(() => serveDomains(testDb, store.id, { add: [alias] })),
        ),
      ),
    ).toEqual([
      "StoreDomain_host_canonical",
      "StoreDomain_host_canonical",
      "StoreDomain_host_canonical",
      "StoreDomain_host_canonical",
      "StoreDomain_host_check",
      "StoreDomain_host_check",
      "StoreDomain_host_check",
    ]);
    const kept = [`${host}:8443`, "localhost:443", "127.0.0.1:4174", longest];
    await serveDomains(testDb, store.id, { add: kept });
    const { data } = await stores({ storeId: store.id }).get();
    expect(data?.domains).toEqual(kept.toSorted());
  });

  test("keeps one default language and a short name in the database, for every writer", async () => {
    const [store, french, english] = await Promise.all([
      createStore({ served: [LOCALE, ENGLISH] }),
      createStore(),
      createStore({ served: [ENGLISH] }),
    ]);
    expect(
      await Promise.all([
        violation(() =>
          testDb.db.transaction(async (tx) => {
            await tx
              .update(storeLocaleTable)
              .set({ isDefault: false })
              .where(eq(storeLocaleTable.storeId, english.id));
            await tx
              .update(storeLocaleTable)
              .set({ storeId: english.id })
              .where(eq(storeLocaleTable.storeId, french.id));
          }),
        ),
        violation(() =>
          testDb.db
            .update(storeLocaleTable)
            .set({ isDefault: false })
            .where(eq(storeLocaleTable.storeId, store.id)),
        ),
        violation(() =>
          testDb.db
            .delete(storeLocaleTable)
            .where(eq(storeLocaleTable.storeId, store.id)),
        ),
        violation(() =>
          testDb.db
            .update(storeTable)
            .set({ name: "" })
            .where(eq(storeTable.id, store.id)),
        ),
      ]),
    ).toEqual([
      "StoreLocale_default_check",
      "StoreLocale_default_check",
      "StoreLocale_default_check",
      "Store_name_check",
    ]);
    const { data } = await stores({ storeId: store.id }).get();
    expect(data?.locales).toEqual([
      { code: LOCALE, isDefault: true },
      { code: ENGLISH, isDefault: false },
    ]);
  });

  test("refuses a handle another store uses or that names a platform host", async () => {
    const store = await createStore();
    const [taken, reserved] = await Promise.all([
      stores.post({
        name: "Copy",
        handle: store.handle,
        locales: [LOCALE],
        defaultLocale: LOCALE,
        currency: "EUR",
        prices: { shareWith: spiceWorldStoreId },
      }),
      stores.post({
        name: "Dashboard",
        handle: "dashboard",
        locales: [LOCALE],
        defaultLocale: LOCALE,
        currency: "EUR",
        prices: { shareWith: spiceWorldStoreId },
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

  test("lets only an owner create a store, and a member edit it", async () => {
    const colleague = await createSession(testDb, "customer", {
      twoFactor: true,
    });
    const organizationId = testDb.shopOrganizationId;
    await auth.api.addMember({
      body: { userId: colleague.userId, organizationId, role: "member" },
    });
    await auth.api.setActiveOrganization({
      body: { organizationId },
      headers: new Headers({ cookie: colleague.cookie }),
    });
    const theirs = treaty(storeRouter, {
      headers: { cookie: colleague.cookie },
    }).stores;
    const handle = `shop-${randomLowerString(10)}`;
    const store = await createStore();

    const { error } = await theirs.post({
      name: "Not theirs",
      handle,
      locales: [LOCALE],
      defaultLocale: LOCALE,
      currency: "EUR",
    });
    expect(error).toMatchObject({
      status: 403,
      value: { code: "STORE_OWNER_REQUIRED" },
    });
    expect(
      await testDb.db.$count(storeTable, eq(storeTable.handle, handle)),
    ).toBe(0);

    const { data: renamed } = await theirs({ storeId: store.id }).patch(
      { name: "Renamed" },
      { headers: { "x-version": store.version } },
    );
    expect(renamed).toMatchObject({ name: "Renamed", handle: store.handle });
  });

  test("keeps each organization's stores to its members", async () => {
    const store = await createStore();
    const outsider = treaty(storeRouter, {
      headers: { cookie: (await createMember(testDb)).cookie },
    });
    const customer = treaty(storeRouter, {
      headers: { cookie: await createSessionCookie(testDb, "customer") },
    });
    const [read, patched, listed, refused] = await Promise.all([
      outsider.stores({ storeId: store.id }).get(),
      outsider
        .stores({ storeId: store.id })
        .patch(
          { name: "taken over" },
          { headers: { "x-version": store.version } },
        ),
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

  test("opens nothing of a member through a store's domain: neither their session nor their API key", async () => {
    const { cookie } = member.headers;
    const { data: key } = await treaty(organizationRouter, member).organization[
      "api-keys"
    ].post({ name: "agent", scopes: ["mcp:read"], expiresInDays: 30 });
    expectDefined(key);
    const listedOn = async (
      origin: string,
      credential: Record<string, string>,
    ) => {
      const { data, error } = await treaty(storeRouter, {
        headers: { ...credential, [PUBLIC_ORIGIN_HEADER]: origin },
      }).stores.get();
      return error
        ? error.status
        : data.some(({ id }) => id === spiceWorldStoreId);
    };
    const dashboard = new URL(env.DASHBOARD_URL).origin;
    expect(
      await Promise.all([
        listedOn(dashboard, { cookie }),
        listedOn(dashboard, { "x-api-key": key.key }),
        listedOn(shopOrigin, { cookie }),
        listedOn(shopOrigin, { "x-api-key": key.key }),
        listedOn("https://unknown.example", { cookie }),
      ]),
    ).toEqual([true, true, 401, 401, 401]);
  });
});

afterAll(() => expectNoDrift(testDb));
