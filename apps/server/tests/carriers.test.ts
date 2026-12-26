import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { LIMITS } from "@rechop/server/lib/rate-limit";
import { carrierRouter } from "@rechop/server/modules/carriers";
import type * as CarrierModel from "@rechop/server/modules/carriers/model";
import { storeRouter } from "@rechop/server/modules/stores";
import { eq } from "drizzle-orm";

import { carrierAccountTable, rateLimitTable } from "../drizzle/schema";
import { testDb } from "./setup";
import {
  beforeSearch,
  boxtalAccount,
  down,
  EMPTY_POSTAL_CODE,
  LOCKER,
  near,
  OUTAGE_POSTAL_CODE,
  PARTIAL_POSTAL_CODE,
  revoke,
  searches,
  SILENT_POSTAL_CODE,
  TOBACCO,
} from "./utils/boxtal";
import {
  createMember,
  createShop,
  createShopper,
  expectDefined,
  joinAsMember,
  LOCALE,
  mockStripe,
} from "./utils/helper";
import { serveDomains } from "./utils/stores";

let stripe: Awaited<ReturnType<typeof mockStripe>>;

beforeAll(async () => {
  stripe = await mockStripe();
});

afterAll(() => stripe.restore());

const query = { locale: LOCALE };

const as = (headers: Record<string, string>) =>
  treaty(carrierRouter, { headers });

const merchant = async () => {
  const { cookie, organizationId } = await createMember(testDb);
  return { cookie, organizationId, account: as({ cookie })["carrier-account"] };
};

const rowOf = async (organizationId: string) =>
  await testDb.db.query.carrierAccount.findFirst({ where: { organizationId } });

const openRelayShop = async (relayAmount: number | null = 390) => {
  const { cookie, organizationId, account } = await merchant();
  const keys = boxtalAccount();
  const store = await createShop(cookie, {
    shipping: [
      { country: "BE", amount: 900, maxDays: 5 },
      { country: "FR", amount: 500, maxDays: 5, relayAmount },
    ],
  });
  const host = `${store.handle}.example.com`;
  await serveDomains(testDb, store.id, { add: [host] });
  const connected = await account.put(keys);
  expect(connected.error).toBeNull();
  const shopper = await createShopper(testDb);
  const customer = await shopper.shopAt(originOf(host), store.id);
  const search = (at: CarrierModel.relaySearch = near) =>
    as({ cookie: shopper.cookie, [PUBLIC_ORIGIN_HEADER]: originOf(host) })
      .stores({ storeId: store.id })
      ["relay-points"].post({ near: at });
  const relay = async () => {
    const { data, error } = await customer.cart.get({ query });
    expect(error).toBeNull();
    return data?.relay;
  };
  return {
    account,
    cookie,
    keys,
    organizationId,
    relay,
    search,
    store,
    userId: shopper.userId,
  };
};

describe.concurrent("Boxtal account of a merchant", () => {
  test("is connected by an owner once Boxtal accepts the keys, sealed and never given back", async () => {
    const { account, organizationId } = await merchant();
    const absent = await account.get();
    expect(absent.error).toMatchObject({
      status: 404,
      value: { code: "CARRIER_ACCOUNT_NOT_FOUND" },
    });

    const keys = boxtalAccount();
    const connected = await account.put(keys);
    expect(connected.data).toEqual({ status: "ACTIVE", testMode: true });
    expect((await account.get()).data).toEqual({
      status: "ACTIVE",
      testMode: true,
    });
    const row = await rowOf(organizationId);
    expect(row?.accessKey).toBe(keys.accessKey);
    expect(row?.secretKey).not.toContain(keys.secretKey);
    expect(
      Buffer.from(row?.secretKey ?? "", "base64").toString("latin1"),
    ).not.toContain(keys.secretKey);

    const others = boxtalAccount();
    expect((await account.put(others)).error).toBeNull();
    expect((await rowOf(organizationId))?.accessKey).toBe(others.accessKey);

    expect((await account.delete()).error).toBeNull();
    expect(await rowOf(organizationId)).toBeUndefined();
    expect((await account.delete()).error?.status).toBe(404);
  });

  test("saves nothing of keys Boxtal refuses or could not check, and keeps the ones it had", async () => {
    const { account, organizationId } = await merchant();
    const keys = boxtalAccount();
    const wrong = { ...keys, secretKey: "wrong" };
    expect((await account.put(wrong)).error).toMatchObject({
      status: 422,
      value: { code: "CARRIER_KEYS_REFUSED" },
    });
    expect(await rowOf(organizationId)).toBeUndefined();

    expect((await account.put(keys)).error).toBeNull();
    const before = await rowOf(organizationId);
    const unchecked = boxtalAccount();
    down.add(unchecked.accessKey);
    expect((await account.put(unchecked)).error).toMatchObject({
      status: 503,
      value: { code: "CARRIER_UNAVAILABLE" },
    });
    expect((await account.put(wrong)).error?.status).toBe(422);
    expect(await rowOf(organizationId)).toEqual(before);
  });

  test("a member sees its state, but only an owner connects or removes it", async () => {
    const { account, organizationId } = await merchant();
    await account.put(boxtalAccount());
    const member = as({
      cookie: await joinAsMember(testDb, organizationId),
    })["carrier-account"];
    expect((await member.get()).data?.status).toBe("ACTIVE");
    const [put, removed] = await Promise.all([
      member.put(boxtalAccount()),
      member.delete(),
    ]);
    for (const { error } of [put, removed]) {
      expect(error).toMatchObject({
        status: 403,
        value: { code: "CARRIER_ACCOUNT_OWNER_REQUIRED" },
      });
    }
    expect((await account.get()).data?.status).toBe("ACTIVE");
  });

  test("stays with its merchant, and its sealed secret opens for no other", async () => {
    const [shop, other] = await Promise.all([openRelayShop(), openRelayShop()]);
    expect((await (await merchant()).account.get()).error?.status).toBe(404);
    await other.account.delete();
    expect((await shop.search()).error).toBeNull();
    expect((await other.search()).error?.status).toBe(409);

    await other.account.put(other.keys);
    const stolen = await rowOf(shop.organizationId);
    expectDefined(stolen);
    await testDb.db
      .update(carrierAccountTable)
      .set({ accessKey: stolen.accessKey, secretKey: stolen.secretKey })
      .where(eq(carrierAccountTable.organizationId, other.organizationId));
    const asked = () =>
      searches.filter(({ accessKey }) => accessKey === stolen.accessKey).length;
    const before = asked();
    expect(await other.relay()).toBeNull();
    expect((await other.search()).error).toMatchObject({
      status: 409,
      value: { code: "RELAY_NOT_OFFERED" },
    });
    expect(asked()).toBe(before);
    expect((await other.account.get()).data?.status).toBe("REFUSED");
    expect(await rowOf(other.organizationId)).toMatchObject({
      refusedAt: null,
    });
  });
});

describe.concurrent("Relay points near a customer", () => {
  test("lists both networks, the nearest first, with their address, position and hours", async () => {
    const { keys, search } = await openRelayShop();
    const { data, error, response } = await search();
    expect(error).toBeNull();
    expect(response.headers.get("cache-control")).toBe("private, no-store");
    const day = [{ opens: "00:00", closes: "24:00" }];
    const split = [
      { opens: "08:00", closes: "12:30" },
      { opens: "14:00", closes: "19:00" },
    ];
    const address = {
      postalCode: near.postalCode,
      city: "LYON",
      country: "FR",
    };
    const position = { latitude: 45.7601, longitude: 4.8335 };
    expect(data).toEqual([
      {
        network: "MONDIAL_RELAY",
        code: LOCKER,
        name: "LOCKER 24/7 BELLECOUR",
        address: { line1: "14 PLACE BELLECOUR", ...address },
        position,
        distance: 121,
        week: {
          mon: day,
          tue: day,
          wed: day,
          thu: day,
          fri: day,
          sat: day,
          sun: day,
        },
      },
      {
        network: "CHRONOPOST",
        code: TOBACCO,
        name: "TABAC DES CELESTINS",
        address: { line1: "3 RUE GASPARIN", ...address },
        position,
        distance: 812,
        week: {
          mon: split,
          tue: split,
          wed: split,
          thu: split,
          fri: split,
          sat: split,
          sun: [],
        },
      },
    ]);
    const asked = searches.findLast((one) => one.accessKey === keys.accessKey);
    expect(asked?.query.get("street")).toBe(near.street);
    expect(asked?.query.getAll("searchNetworks")).toEqual([
      "MONR_NETWORK",
      "CHRP_SHOP_ONLY_NETWORK",
    ]);
  });

  test("a point Boxtal describes badly takes none of the others away", async () => {
    const { search } = await openRelayShop();
    const { data } = await search({ postalCode: PARTIAL_POSTAL_CODE });
    expect(data).toMatchObject([
      { code: TOBACCO, week: { mon: [], sat: [], sun: [] } },
    ]);
  });

  test("answers an empty list where there is none, and refuses a search it cannot make", async () => {
    const { search } = await openRelayShop();
    expect((await search({ postalCode: EMPTY_POSTAL_CODE })).data).toEqual([]);
    expect((await search({ postalCode: "6900" })).error?.status).toBe(422);
    expect((await search({ ...near, city: " " })).error?.status).toBe(422);
  });

  test("tells a customer to retry when Boxtal fails or stays silent, and keeps the account", async () => {
    const { account, relay, search } = await openRelayShop();
    const answers = await Promise.all(
      [OUTAGE_POSTAL_CODE, SILENT_POSTAL_CODE].map((postalCode) =>
        search({ postalCode }),
      ),
    );
    for (const { error } of answers) {
      expect(error).toMatchObject({
        status: 503,
        value: { code: "RELAY_UNAVAILABLE" },
      });
    }
    expect((await account.get()).data?.status).toBe("ACTIVE");
    expect(await relay()).toEqual({ amount: 390 });
  });

  test("the choice needs both a price and an account, and an account removed leaves the price", async () => {
    const shop = await openRelayShop(null);
    expect(await shop.relay()).toBeNull();
    expect((await shop.search()).error).toMatchObject({
      status: 409,
      value: { code: "RELAY_NOT_OFFERED" },
    });

    const store = treaty(storeRouter, {
      headers: { cookie: shop.cookie },
    }).stores({ storeId: shop.store.id });
    const priced = await store.patch(
      {
        shipping: {
          update: [{ country: "FR", amount: 500, maxDays: 5, relayAmount: 0 }],
        },
      },
      { headers: { "x-version": shop.store.version } },
    );
    expect(priced.error).toBeNull();
    expect(await shop.relay()).toEqual({ amount: 0 });

    await shop.account.delete();
    expect(await shop.relay()).toBeNull();
    expect((await store.get()).data?.shipping).toEqual([
      { country: "BE", amount: 900, maxDays: 5, relayAmount: null },
      { country: "FR", amount: 500, maxDays: 5, relayAmount: 0 },
    ]);
  });

  test("keys revoked at Boxtal hide the choice until the merchant connects again", async () => {
    const shop = await openRelayShop();
    expect(await shop.relay()).toEqual({ amount: 390 });
    revoke(shop.keys);
    expect((await shop.search()).error).toMatchObject({
      status: 409,
      value: { code: "RELAY_NOT_OFFERED" },
    });
    expect(await shop.relay()).toBeNull();
    expect((await shop.account.get()).data?.status).toBe("REFUSED");

    expect((await shop.account.put(boxtalAccount())).data?.status).toBe(
      "ACTIVE",
    );
    expect(await shop.relay()).toEqual({ amount: 390 });
    expect((await shop.search()).error).toBeNull();
  });

  test("a refusal of old keys that ends late does not refuse the new ones", async () => {
    const shop = await openRelayShop();
    revoke(shop.keys);
    beforeSearch.set(shop.keys.accessKey, () =>
      shop.account.put(boxtalAccount()),
    );
    expect((await shop.search()).error?.status).toBe(409);
    expect((await shop.account.get()).data?.status).toBe("ACTIVE");
    expect((await shop.search()).error).toBeNull();
  });

  test("a customer who searches without end is stopped, and nobody else", async () => {
    const [shop, other] = await Promise.all([openRelayShop(), openRelayShop()]);
    await testDb.db.insert(rateLimitTable).values({
      key: `relay:search:${shop.store.id}:${shop.userId}`,
      count: LIMITS["relay:search"].max,
      resetAt: new Date(Date.now() + 3_600_000),
    });
    expect((await shop.search()).error).toMatchObject({
      status: 429,
      value: { code: "RELAY_LIMIT_REACHED", resetAt: expect.anything() },
    });
    expect((await other.search()).error).toBeNull();
  });
});
