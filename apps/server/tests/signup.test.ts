import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { env } from "@rechop/server/lib/env";
import { cartRouter } from "@rechop/server/modules/carts";
import { ordersRouter } from "@rechop/server/modules/orders";
import { organizationRouter } from "@rechop/server/modules/organizations";
import { RECHOP_TERMS_VERSION } from "@rechop/server/modules/organizations/constants";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import { authHandler } from "@rechop/server/plugins/auth.plugin";
import { and, eq, inArray, sql } from "drizzle-orm";

import {
  localeTable,
  locationTable,
  memberTable,
  orderTable,
  organizationTable,
  sessionTable,
  storeTable,
  termsAcceptanceTable,
  userTable,
} from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import { lastEmailTo } from "./utils/auth-services";
import {
  createSession,
  createTestCategory,
  delivery,
  enableTwoFactor,
  expectDefined,
  expectSingle,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  ownStock,
  randomLowerString,
  runBlocked,
  shopOrigin,
  shopPages,
  slugOf,
  termsIdOf,
  translated,
  waitFor,
} from "./utils/helper";

const password = "a-long-unique-test-passphrase";
const APPROVAL_LINK = /href="(?<link>[^"]*verify-email[^"]*)"/u;
const RESET_LINK = /reset-password\/(?<token>[^?"&/]+)/u;

let caller = 0;
const newCallerAddress = () => {
  caller += 1;
  return `198.19.${Math.floor(caller / 250)}.${(caller % 250) + 1}`;
};

const cookiesOf = (response: Response) =>
  response.headers
    .getSetCookie()
    .map((one) => one.split(";")[0])
    .join("; ");

const post = async (path: string, body: object, ip = newCallerAddress()) => {
  const response = await authHandler(
    new Request(`${env.BETTER_AUTH_URL}/api/auth${path}`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: env.DASHBOARD_URL,
        "cf-connecting-ip": ip,
      },
      body: JSON.stringify(body),
    }),
  );
  return { status: response.status, cookie: cookiesOf(response) };
};

const sessionOf = async (cookie: string) =>
  await (
    await authHandler(
      new Request(
        `${env.BETTER_AUTH_URL}/api/auth/get-session?disableCookieCache=true`,
        { headers: { cookie } },
      ),
    )
  ).json();

const organizationAs = (cookie: string) =>
  treaty(organizationRouter, { headers: { cookie } }).organization;

const newHandle = () => `boutique-${randomLowerString(10)}`;

const store = (handle = newHandle()) => ({
  name: "Épices du Sud",
  handle,
  currency: "EUR" as const,
  locale: LOCALE,
  terms: RECHOP_TERMS_VERSION,
});

const signUp = async () => {
  const email = `${randomLowerString()}@example.com`;
  expect(
    (await post("/sign-up/email", { email, password, name: "Marchand" }))
      .status,
  ).toBe(200);
  const link = lastEmailTo(email)?.html.match(APPROVAL_LINK)?.groups?.link;
  expectDefined(link);
  const mailbox = cookiesOf(
    await authHandler(
      new Request(link.replaceAll("&amp;", "&"), {
        headers: { "cf-connecting-ip": newCallerAddress() },
      }),
    ),
  );
  const { cookie } = await post("/sign-in/email", { email, password });
  return { email, mailbox, cookie };
};

const openStore = async () => {
  const merchant = await signUp();
  const { data, error } = await organizationAs(merchant.cookie).post(store());
  expect(error).toBeNull();
  expectDefined(data);
  const [owner] = await testDb.db
    .select({ userId: memberTable.userId })
    .from(memberTable)
    .where(eq(memberTable.organizationId, data.organizationId));
  expectDefined(owner);
  return { ...merchant, ...data, userId: owner.userId };
};

await mockStripe();
await mockUtapi();
const image = `${import.meta.dir}/public/cumin.webp`;

describe.concurrent("merchant signup", () => {
  test("a stranger signs up, confirms the mailbox and opens a store with no address", async () => {
    const { email, mailbox, cookie } = await signUp();
    const body = store();

    const unconfirmed = await organizationAs(mailbox).post(body);
    expect(unconfirmed.error).toMatchObject({
      status: 403,
      value: { code: "SIGN_IN_CONFIRMATION_REQUIRED" },
    });

    const { data, error, status } = await organizationAs(cookie).post(body);
    expect(error).toBeNull();
    expect(status).toBe(201);
    expectDefined(data);
    const { organizationId } = data;
    expect(data.store).toMatchObject({
      name: "Épices du Sud",
      handle: body.handle,
      currency: "EUR",
      assortment: "ALL",
      locales: [{ code: LOCALE, isDefault: true }],
      shipping: [],
      domains: [],
      sharesPricesWith: [],
    });
    const [organization] = await testDb.db
      .select()
      .from(organizationTable)
      .where(eq(organizationTable.id, organizationId));
    expect(organization?.name).toBe("Épices du Sud");
    expect(
      await testDb.db
        .select({ role: memberTable.role })
        .from(memberTable)
        .where(eq(memberTable.organizationId, organizationId)),
    ).toEqual([{ role: "owner" }]);
    expect(
      await testDb.db
        .select({
          code: localeTable.code,
          enabled: localeTable.enabled,
          isDefault: localeTable.isDefault,
        })
        .from(localeTable)
        .where(eq(localeTable.organizationId, organizationId)),
    ).toEqual([{ code: LOCALE, enabled: true, isDefault: true }]);
    const places = await testDb.db
      .select({ id: locationTable.id, name: locationTable.name })
      .from(locationTable)
      .where(eq(locationTable.organizationId, organizationId));
    expect(places).toMatchObject([{ name: "Principal" }]);
    expect(data.store.locations).toEqual(places.map(({ id }) => id));
    const [owner] = await testDb.db
      .select({ userId: memberTable.userId })
      .from(memberTable)
      .where(eq(memberTable.organizationId, organizationId));
    expect(
      await testDb.db
        .select({ activeOrganizationId: sessionTable.activeOrganizationId })
        .from(sessionTable)
        .where(eq(sessionTable.userId, String(owner?.userId))),
    ).toEqual([{ activeOrganizationId: organizationId }]);
    expect(await sessionOf(mailbox)).toBeNull();
    const welcome = lastEmailTo(email);
    expect(welcome?.subject).toBe("Rechop - Épices du Sud est créée");
    expect(welcome?.html).toContain(
      `href="${env.DASHBOARD_URL}/${organization?.slug}"`,
    );
    expect((await organizationAs(cookie).team.get()).error).toMatchObject({
      status: 403,
      value: { code: "TWO_FACTOR_SETUP_REQUIRED" },
    });
  });

  test("opening a store keeps who accepted Rechop's terms, and which version", async () => {
    const { organizationId, userId, cookie } = await openStore();

    expect(
      await testDb.db
        .select({
          userId: termsAcceptanceTable.userId,
          version: termsAcceptanceTable.version,
        })
        .from(termsAcceptanceTable)
        .where(eq(termsAcceptanceTable.organizationId, organizationId)),
    ).toEqual([{ userId, version: RECHOP_TERMS_VERSION }]);
    await enableTwoFactor(testDb, userId);
    expect((await organizationAs(cookie).terms.get()).data).toEqual({
      version: RECHOP_TERMS_VERSION,
      accepted: RECHOP_TERMS_VERSION,
      acceptedAt: expect.any(Date),
      owner: true,
    });
  });

  test("opens no store without the terms in force accepted", async () => {
    const { cookie, email } = await signUp();
    const { terms: _, ...unaccepted } = store();

    const missing = await organizationAs(cookie).post(
      unaccepted as ReturnType<typeof store>,
    );
    expect(missing.status).toBe(422);
    const outdated = await organizationAs(cookie).post({
      ...store(),
      terms: RECHOP_TERMS_VERSION + 1,
    });
    expect(outdated.error).toMatchObject({
      status: 409,
      value: { code: "RECHOP_TERMS_CHANGED", version: RECHOP_TERMS_VERSION },
    });
    expect(
      await testDb.db
        .select({ id: memberTable.id })
        .from(memberTable)
        .innerJoin(userTable, eq(userTable.id, memberTable.userId))
        .where(eq(userTable.email, email)),
    ).toEqual([]);
  });

  test("names the organization in its address, apart from another of the same name", async () => {
    const name = `Café & Épices ${randomLowerString(10)}`;
    const open = async () => {
      const { cookie } = await signUp();
      const { data, error } = await organizationAs(cookie).post({
        ...store(),
        name,
      });
      expect(error).toBeNull();
      expectDefined(data);
      return data.organizationId;
    };
    const ids = await Promise.all([open(), open()]);
    const slugs = await Promise.all(ids.map((id) => slugOf(testDb, id)));
    const readable = `cafe-epices-${name.split(" ").at(-1)}`;

    expect(slugs).toContain(readable);
    const suffixed = ids[slugs.indexOf(readable) === 0 ? 1 : 0];
    expect(slugs).toContain(`${readable}-${suffixed?.slice(0, 8)}`);
  });

  test("never gives an organization the address of a page of the dashboard", async () => {
    const { cookie } = await signUp();
    const { data, error } = await organizationAs(cookie).post({
      ...store(),
      name: "Platform",
    });
    expect(error).toBeNull();
    expectDefined(data);
    const { organizationId } = data;

    expect(await slugOf(testDb, organizationId)).toBe(
      `platform-${organizationId.slice(0, 8)}`,
    );
  });

  test("welcomes the owner in the language of their store", async () => {
    const { email, cookie } = await signUp();
    const { error } = await organizationAs(cookie).post({
      ...store(),
      locale: "en",
    });
    expect(error).toBeNull();
    expect(lastEmailTo(email)).toMatchObject({
      subject: "Rechop - Épices du Sud is created",
      html: expect.stringContaining("Welcome! Your store"),
    });
  });

  test("a session opened before a password reset no longer reaches the account", async () => {
    const { email, cookie } = await signUp();
    expect(
      (
        await post("/request-password-reset", {
          email,
          redirectTo: `${env.DASHBOARD_URL}/reset-password`,
        })
      ).status,
    ).toBe(200);
    const token = lastEmailTo(email)?.html.match(RESET_LINK)?.groups?.token;
    expectDefined(token);
    expect(
      (
        await post("/reset-password", {
          token,
          newPassword: "another-long-test-passphrase",
        })
      ).status,
    ).toBe(200);

    expect(await sessionOf(cookie)).toBeNull();
    expect((await organizationAs(cookie).post(store())).error?.status).toBe(
      401,
    );
  });

  test("keeps one team per account", async () => {
    const merchant = await openStore();
    const again = await organizationAs(merchant.cookie).post(store());
    expect(again.error).toMatchObject({
      status: 409,
      value: { code: "ALREADY_MERCHANT" },
    });
    const spiceWorld = await createSession(testDb, "member");
    const member = await organizationAs(spiceWorld.cookie).post(store());
    expect(member.error).toMatchObject({
      status: 409,
      value: { code: "ALREADY_MERCHANT" },
    });
    expect(
      await testDb.db.$count(
        memberTable,
        eq(memberTable.userId, merchant.userId),
      ),
    ).toBe(1);
  });

  test("opens one store when one account submits the form twice at once", async () => {
    const { cookie, email } = await signUp();
    const [user] = await testDb.db.query.user.findMany({ where: { email } });
    expectDefined(user);
    const bodies = [store(), store()] as const;
    const [first, second] = await runBlocked(
      testDb,
      (tx) =>
        tx
          .select({ id: userTable.id })
          .from(userTable)
          .where(eq(userTable.id, user.id))
          .for("update"),
      () =>
        Promise.all([
          organizationAs(cookie).post(bodies[0]),
          organizationAs(cookie).post(bodies[1]),
        ]),
      async () => {
        await waitFor(async () => {
          const waiting = await testDb.db.execute(
            sql`select 1 from pg_stat_activity
              where wait_event_type = 'Lock' and datname = current_database()
                and query ilike 'select "id" from "user"%'`,
          );
          expect(waiting.length).toBeGreaterThanOrEqual(2);
        });
      },
    );
    const [won, lost] = first.data ? [first, second] : [second, first];
    expect(won.status).toBe(201);
    expect(lost.error).toMatchObject({
      status: 409,
      value: { code: "ALREADY_MERCHANT" },
    });
    expect(
      await testDb.db.$count(memberTable, eq(memberTable.userId, user.id)),
    ).toBe(1);
    expect(
      await testDb.db.$count(
        storeTable,
        inArray(
          storeTable.handle,
          bodies.map(({ handle }) => handle),
        ),
      ),
    ).toBe(1);
  });

  test("gives a handle to one of two accounts that take it at once", async () => {
    const accounts = await Promise.all([signUp(), signUp()]);
    const body = store();
    const opened = await Promise.all(
      accounts.map(({ cookie }) => organizationAs(cookie).post(body)),
    );
    expect(opened.map(({ status }) => status).toSorted()).toEqual([201, 409]);
    const lost = opened.find(({ status }) => status === 409);
    expect(lost?.error).toMatchObject({
      value: { code: "STORE_HANDLE_TAKEN" },
    });
    const users = await testDb.db.query.user.findMany({
      where: { email: { in: accounts.map(({ email }) => email) } },
    });
    expect(
      await testDb.db.$count(
        memberTable,
        inArray(
          memberTable.userId,
          users.map(({ id }) => id),
        ),
      ),
    ).toBe(1);
    expect(
      await testDb.db.$count(storeTable, eq(storeTable.handle, body.handle)),
    ).toBe(1);
  });

  test("checks the handle, and refuses a taken or reserved one without creating anything", async () => {
    const [merchant, stranger] = await Promise.all([openStore(), signUp()]);
    const { handles } = organizationAs(stranger.cookie);
    const fresh = newHandle();
    expect((await handles({ handle: fresh }).get()).data).toEqual({
      handle: fresh,
    });
    expect(
      (await handles({ handle: merchant.store.handle }).get()).error,
    ).toMatchObject({ status: 409, value: { code: "STORE_HANDLE_TAKEN" } });
    const reserved = await Promise.all(
      ["ssh", "shop", "www", "mon-pr-shop", "dashboard"].map(
        async (handle) => (await handles({ handle }).get()).error,
      ),
    );
    for (const error of reserved) {
      expect(error).toMatchObject({
        status: 422,
        value: { code: "STORE_HANDLE_RESERVED" },
      });
    }

    const taken = await organizationAs(stranger.cookie).post(
      store(merchant.store.handle),
    );
    expect(taken.error).toMatchObject({
      status: 409,
      value: { code: "STORE_HANDLE_TAKEN" },
    });
    const preview = await organizationAs(stranger.cookie).post(
      store("ma-boutique-pr-12"),
    );
    expect(preview.error).toMatchObject({
      status: 422,
      value: { code: "STORE_HANDLE_RESERVED" },
    });
    const [user] = await testDb.db.query.user.findMany({
      where: { email: stranger.email },
    });
    expectDefined(user);
    expect(
      await testDb.db.$count(memberTable, eq(memberTable.userId, user.id)),
    ).toBe(0);

    const spiceWorld = await createSession(testDb, "member");
    const { error } = await treaty(storeRouter, {
      headers: { cookie: spiceWorld.cookie },
    }).stores.post({
      name: "SSH",
      handle: "ssh",
      locales: [LOCALE],
      defaultLocale: LOCALE,
      currency: "EUR",
    });
    expect(error).toMatchObject({
      status: 422,
      value: { code: "STORE_HANDLE_RESERVED" },
    });
  });

  test("a storefront customer opens a store with the same account", async () => {
    const customer = await createSession(testDb, "customer", {
      twoFactor: false,
    });
    const { data, error } = await organizationAs(customer.cookie).post(store());
    expect(error).toBeNull();
    expect(
      await testDb.db.$count(
        memberTable,
        and(
          eq(memberTable.userId, customer.userId),
          eq(memberTable.organizationId, String(data?.organizationId)),
          eq(memberTable.role, "owner"),
        ),
      ),
    ).toBe(1);
  });

  test("a session of the dashboard buys nothing in a store, which no host serves until Rechop gives it one", async () => {
    const merchant = await openStore();
    await enableTwoFactor(testDb, merchant.userId);
    const owner = { headers: { cookie: merchant.cookie } };
    const storeId = merchant.store.id;
    const category = await createTestCategory({
      testDb,
      organizationId: merchant.organizationId,
    });
    const created = await treaty(productsRouter, owner).products.post({
      translations: translated(`poivre ${randomLowerString(8)}`),
      status: "PUBLISHED",
      categoryId: category.id,
      images: [{ position: 0, file: file(image) }],
      ...ownStock([
        {
          prices: [{ storeId, amount: 900 }],
          inventory: { quantity: 10, lowStockAt: 0 },
          attributeValueIds: [],
        },
      ]),
    });
    expect(created.error).toBeNull();
    expectSingle(created.data);
    const [variant] = created.data.variants;
    expectDefined(variant);
    const rated = await treaty(storeRouter, owner)
      .stores({ storeId })
      .patch(
        { shipping: { create: [{ country: "FR", amount: 500, maxDays: 5 }] } },
        { headers: { "x-version": merchant.store.version } },
      );
    expect(rated.error).toBeNull();

    const shopper = await createSession(testDb, "customer");
    const query = { locale: LOCALE };
    const attempts = await Promise.all(
      [
        shopOrigin,
        `http://${merchant.store.handle}.localhost:4172`,
        env.DASHBOARD_URL,
      ].map(async (origin) => {
        const { checkout } = treaty(cartRouter, {
          headers: { cookie: shopper.cookie, origin },
        }).stores({ storeId });
        const body = {
          ...shopPages,
          delivery,
          termsId: await termsIdOf(storeId),
        };
        const added = await checkout.post(
          { ...body, items: [{ variantId: variant.id, quantity: 1 }] },
          { query },
        );
        const paid = await checkout.post(body, { query });
        return [added.error, paid.error];
      }),
    );
    for (const [added, paid] of attempts) {
      expect(added).toMatchObject({
        status: 401,
        value: { code: "SESSION_REQUIRED" },
      });
      expect(paid).toMatchObject({
        status: 401,
        value: { code: "BUYER_REQUIRED" },
      });
    }
    expect(
      await testDb.db.$count(orderTable, eq(orderTable.storeId, storeId)),
    ).toBe(0);
    const served = await treaty(storeRouter)
      .stores.host({ host: `${merchant.store.handle}.rechop.app` })
      .get();
    expect(served.error?.status).toBe(404);
  });

  test("the new merchant sees only its own store and catalog, and Spice World not theirs", async () => {
    const merchant = await openStore();
    await enableTwoFactor(testDb, merchant.userId);
    const mine = await treaty(storeRouter, {
      headers: { cookie: merchant.cookie },
    }).stores.get();
    expect(mine.data?.map(({ id }) => id)).toEqual([merchant.store.id]);
    const products = await treaty(productsRouter, {
      headers: { cookie: merchant.cookie },
    }).products.get({ query: { locale: LOCALE } });
    expect(products.error).toBeNull();
    expect(products.data).toEqual([]);
    const orders = await treaty(ordersRouter, {
      headers: { cookie: merchant.cookie },
    }).orders.get({ query: {} });
    expect(orders.error).toBeNull();
    expect(orders.data).toEqual([]);
    const team = await organizationAs(merchant.cookie).team.get();
    expect(team.data?.members.map(({ email }) => email)).toEqual([
      merchant.email,
    ]);

    const spiceWorld = await createSession(testDb, "member");
    const theirs = await treaty(storeRouter, {
      headers: { cookie: spiceWorld.cookie },
    }).stores.get();
    expect(theirs.data?.map(({ id }) => id)).toContain(spiceWorldStoreId);
    expect(theirs.data?.map(({ id }) => id)).not.toContain(merchant.store.id);
    const other = await treaty(storeRouter, {
      headers: { cookie: spiceWorld.cookie },
    })
      .stores({ storeId: merchant.store.id })
      .get();
    expect(other.error?.status).toBe(404);
    const theirTeam = await organizationAs(spiceWorld.cookie).team.get();
    expect(theirTeam.error).toBeNull();
    expect(theirTeam.data?.members.map(({ email }) => email)).not.toContain(
      merchant.email,
    );
    expect(
      await testDb.db.$count(
        storeTable,
        eq(storeTable.organizationId, merchant.organizationId),
      ),
    ).toBe(1);
  });

  test("limits sign-ups to three per address in ten minutes", async () => {
    const ip = newCallerAddress();
    const statuses = await Promise.all(
      Array.from(
        { length: 4 },
        async () =>
          (
            await post(
              "/sign-up/email",
              {
                email: `${randomLowerString()}@example.com`,
                password,
                name: "Robot",
              },
              ip,
            )
          ).status,
      ),
    );
    statuses.sort();
    expect(statuses).toEqual([200, 200, 200, 429]);
  });
});
