import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { api } from "@rechop/server/api";
import { apiUrl } from "@rechop/server/lib/env";
import { SITE_SCOPES } from "@rechop/server/lib/scopes";
import { accountRouter } from "@rechop/server/modules/account";
import { locationRouter } from "@rechop/server/modules/locations";
import { MAX_EXCEPTIONS } from "@rechop/server/modules/locations/constants";
import { auth } from "@rechop/server/plugins/auth.plugin";
import { eq } from "drizzle-orm";

import type { Code, SiteScope } from "../../../../packages/sdk/src/admin";
import {
  createRechopAdmin,
  messageOf,
  MESSAGES,
  rechopSignIn,
} from "../../../../packages/sdk/src/admin";
import { memberTable, userTable } from "../../drizzle/schema";
import { testDb } from "../setup";
import {
  createShop,
  createTestCategory,
  expectDefined,
  expectNoDrift,
  file,
  LOCALE,
  mockUtapi,
  named,
  randomLowerString,
  translated,
} from "../utils/helper";
import { hours } from "../utils/pickup-place";
import {
  comeBack,
  connect,
  createOwner,
  join,
  PREFIX,
  REDIRECT_URI,
  served,
} from "../utils/sites";

const PHOTO = `${import.meta.dir}/../public/cumin.webp`;
const TRAILING_SLASH = /\/$/u;

beforeAll(async () => {
  await mockUtapi();
  await auth.api.signJWT({ body: { payload: { sub: "jwks" } } });
});

afterAll(async () => {
  await expectNoDrift(testDb);
});

const ALL: SiteScope[] = ["catalog:write", "gallery:write"];

const siteOf = (
  { clientId, clientSecret }: Awaited<ReturnType<typeof connect>>,
  scopes: SiteScope[],
) =>
  rechopSignIn({
    clientId,
    clientSecret,
    apiUrl,
    fetch: served,
    redirectUri: REDIRECT_URI,
    scopes,
  });

const signInTo = async (cookie: string, scopes = ALL) => {
  const site = await connect(cookie, scopes);
  return { site, signIn: siteOf(site, scopes) };
};

const enter = async (
  signIn: Awaited<ReturnType<typeof signInTo>>["signIn"],
  cookie: string,
) => {
  const { state, url, verifier } = await signIn.start();
  const { data, error } = await signIn.finish({
    state,
    verifier,
    url: await comeBack(cookie, url),
  });
  expect(error).toBeNull();
  expectDefined(data);
  return data;
};

const adminOf = (accessToken: string) =>
  createRechopAdmin({ accessToken, apiUrl, fetch: served });

const openBackOffice = async (scopes = ALL) => {
  const owner = await createOwner();
  const [shop, member, connected] = await Promise.all([
    createShop(owner.cookie),
    join(owner.organizationId, "member"),
    signInTo(owner.cookie, scopes),
  ]);
  const tokens = await enter(connected.signIn, member.cookie);
  return {
    ...connected,
    admin: adminOf(tokens.accessToken),
    member,
    owner,
    shop,
    tokens,
  };
};

const dish = (categoryId: string, storeId: string, amount = 1290) => ({
  categoryId,
  status: "PUBLISHED" as const,
  translations: translated(`dal ${randomLowerString(8)}`),
  images: [{ position: 0, file: file(PHOTO) }],
  variants: [
    { attributeValueIds: [], prices: [{ storeId, amount }], stock: null },
  ],
});

describe.concurrent("the sign-in of a back-office", () => {
  test("a member signs in once, and their token names what the site may do", async () => {
    const { shop, tokens, admin } = await openBackOffice();
    expect(tokens.scopes).toEqual(ALL);
    expect(tokens.expiresAt).toBeGreaterThan(Date.now() + 3_500_000);
    expect(tokens.expiresAt).toBeLessThanOrEqual(Date.now() + 3_600_000);
    const { data: stores } = await admin.stores.list();
    expect(stores?.map(({ id }) => id)).toEqual([shop.id]);
    expect(stores?.[0]?.createdAt).toBeInstanceOf(Date);
  });

  test("a return this browser did not start, without its cookie or used twice opens nothing", async () => {
    const owner = await createOwner();
    const { signIn } = await signInTo(owner.cookie);
    const mine = await signIn.start();
    const other = await signIn.start();
    const url = await comeBack(owner.cookie, mine.url);
    const refused = await Promise.all([
      signIn.finish({ ...other, url }),
      signIn.finish({ state: undefined, url, verifier: undefined }),
      signIn.finish({ ...mine, url: REDIRECT_URI }),
      signIn.finish({ ...mine, url, verifier: other.verifier }),
    ]);
    for (const { error } of refused) {
      expect(error?.code).toBe("SIGN_IN_EXPIRED");
    }

    const again = await signIn.start();
    const returned = {
      ...again,
      url: await comeBack(owner.cookie, again.url),
    };
    expect((await signIn.finish(returned)).error).toBeNull();
    expect((await signIn.finish(returned)).error?.code).toBe("SIGN_IN_EXPIRED");
  });

  test("a member who refuses, and a site with a wrong secret, are told apart", async () => {
    const owner = await createOwner();
    const { site, signIn } = await signInTo(owner.cookie);
    const started = await signIn.start();
    const { error: cancelled } = await signIn.finish({
      ...started,
      url: await comeBack(owner.cookie, started.url, false),
    });
    expect(cancelled?.code).toBe("SIGN_IN_CANCELLED");
    expect(messageOf(cancelled ?? undefined, "fr")).toBe(
      "La connexion avec Rechop a été annulée.",
    );

    const tokens = await enter(signIn, owner.cookie);
    const misconfigured = rechopSignIn({
      clientId: site.clientId,
      clientSecret: "rca_wrong",
      apiUrl,
      fetch: served,
      redirectUri: REDIRECT_URI,
      scopes: ALL,
    });
    const { error } = await misconfigured.refresh(tokens.refreshToken);
    expect(error).toMatchObject({
      code: "SITE_NOT_ACCEPTED",
      detail: expect.stringContaining("invalid_client"),
    });
    expect((await signIn.refresh(tokens.refreshToken)).error).toBeNull();
  });

  test("tabs that refresh at the same instant, on any of the site's servers, all stay signed in on the same tokens", async () => {
    const { signIn, site, tokens } = await openBackOffice();
    const servers = Array.from({ length: 4 }, () => siteOf(site, ALL));
    const tabs = await Promise.all(
      servers.map((server) => server.refresh(tokens.refreshToken)),
    );
    expect(tabs.filter((tab) => tab.error)).toEqual([]);
    const [first] = tabs;
    expectDefined(first?.data);
    expect(new Set(tabs.map(({ data }) => data?.refreshToken))).toEqual(
      new Set([first.data.refreshToken]),
    );
    expect(first.data.refreshToken).not.toBe(tokens.refreshToken);
    expect(first.data.scopes).toEqual(ALL);
    const { error } = await adminOf(first.data.accessToken).products.count();
    expect(error).toBeNull();
    expect((await signIn.refresh(first.data.refreshToken)).error).toBeNull();
  });

  test("a revoked site and a member who left open nothing, and must sign in again", async () => {
    const { admin, member, owner, signIn, site, tokens } =
      await openBackOffice();
    const left = await join(owner.organizationId, "member");
    const leaving = await enter(signIn, left.cookie);
    const { error: kept } = await treaty(accountRouter, {
      headers: { cookie: member.cookie },
    })
      .account.apps({ clientId: site.clientId })
      .delete();
    expect(kept).toBeNull();
    await testDb.db
      .delete(memberTable)
      .where(eq(memberTable.id, left.memberId));

    const calls = await Promise.all([
      admin.products.count(),
      adminOf(leaving.accessToken).products.count(),
    ]);
    for (const { error } of calls) {
      expect(error).toMatchObject({ status: 401, code: "SIGN_IN_REQUIRED" });
    }
    const refreshes = await Promise.all([
      signIn.refresh(tokens.refreshToken),
      signIn.refresh(leaving.refreshToken),
    ]);
    for (const { error } of refreshes) {
      expect(error).toMatchObject({ status: 401, code: "SIGN_IN_ENDED" });
    }
    const back = await enter(signIn, member.cookie);
    expect((await adminOf(back.accessToken).products.count()).error).toBeNull();
  });

  test("a member without two-factor any more is told so by every step, and comes back once it is on", async () => {
    const { admin, member, signIn, tokens } = await openBackOffice();
    const setTwoFactor = (twoFactorEnabled: boolean) =>
      testDb.db
        .update(userTable)
        .set({ twoFactorEnabled })
        .where(eq(userTable.id, member.userId));
    const twoFactor = { status: 403, code: "TWO_FACTOR_SETUP_REQUIRED" };

    const started = await signIn.start();
    const url = await comeBack(member.cookie, started.url);
    await setTwoFactor(false);
    expect((await admin.products.count()).error).toMatchObject(twoFactor);
    const { error } = await signIn.refresh(tokens.refreshToken);
    expect(error).toMatchObject(twoFactor);
    expect(messageOf(error ?? undefined, "fr")).toBe(
      "Activez la double authentification dans votre compte Rechop, puis revenez.",
    );
    expect((await signIn.finish({ ...started, url })).error).toMatchObject(
      twoFactor,
    );

    await setTwoFactor(true);
    expect((await signIn.refresh(tokens.refreshToken)).error).toBeNull();
  });

  test("a version that is no number is refused without repeating the member's token", async () => {
    const { admin, tokens } = await openBackOffice();
    const id = Bun.randomUUIDv7();
    const refused = await Promise.all([
      admin.products.update(id, Number.NaN, { status: "DRAFT" }),
      admin.categories.update(id, Number.NaN, {}),
      admin.stores.update(id, Number.NaN, { gallery: {} }),
    ]);
    for (const { error } of refused) {
      expect(error).toMatchObject({ status: 422, code: "validation" });
      expect(JSON.stringify(error)).not.toContain(tokens.accessToken);
    }
  });
});

describe.concurrent("the catalog from a back-office", () => {
  test("a dish with its choices is made, priced, drafted and published again", async () => {
    const { admin, shop } = await openBackOffice(["catalog:write"]);
    const { data: category, error: noCategory } = await admin.categories.create(
      {
        translations: named(`plats ${randomLowerString(8)}`),
        file: file(PHOTO),
        attributes: [
          {
            translations: named("taille"),
            values: [
              { translations: named("petit") },
              { translations: named("grand") },
            ],
          },
        ],
      },
    );
    expect(noCategory).toBeNull();
    expectDefined(category);
    const sizes = category.attributes[0]?.values.map(({ id }) => id) ?? [];

    const { data: made, error } = await admin.products.create({
      ...dish(category.id, shop.id),
      variants: sizes.map((size, index) => ({
        attributeValueIds: [size],
        prices: [{ storeId: shop.id, amount: 990 + index * 300 }],
        stock: null,
      })),
    });
    expect(error).toBeNull();
    expectDefined(made);
    expect(made).toMatchObject({ status: "PUBLISHED", taxRate: 2000 });
    expect(made.images).toHaveLength(1);
    expect(made.createdAt).toBeInstanceOf(Date);

    const [small] = made.variants;
    expectDefined(small);
    const { data: drafted } = await admin.products.update(
      made.id,
      made.version,
      { status: "DRAFT" },
    );
    expect(drafted?.status).toBe("DRAFT");
    const { data: published, error: unpublished } = await admin.products.update(
      made.id,
      drafted?.version ?? 0,
      {
        status: "PUBLISHED",
        taxRate: 1000,
        variants: {
          update: [
            {
              id: small.id,
              prices: { update: [{ storeId: shop.id, amount: 1090 }] },
            },
          ],
        },
      },
    );
    expect(unpublished).toBeNull();
    const { data: read } = await admin.products.get(made.id, {
      locale: LOCALE,
    });
    expect(read).toMatchObject({
      status: "PUBLISHED",
      taxRate: 1000,
      version: published?.version,
    });
    expect(read?.variants.find(({ id }) => id === small.id)?.prices).toEqual({
      [shop.id]: 1090,
    });

    const { error: stale } = await admin.products.update(
      made.id,
      made.version,
      { status: "DRAFT" },
    );
    expect(stale).toMatchObject({ status: 409, code: "VERSION_CONFLICT" });
    expect(messageOf(stale ?? undefined, "en")).toBe(
      "Someone changed this in the meantime. Reload the page and try again.",
    );
    const { data: after } = await admin.products.get(made.id, {
      locale: LOCALE,
    });
    expect(after?.status).toBe("PUBLISHED");
  });

  test("a menu lets the customer choose its dishes", async () => {
    const { admin, owner, shop } = await openBackOffice(["catalog:write"]);
    const category = await createTestCategory({
      testDb,
      organizationId: owner.organizationId,
    });
    const made = await Promise.all([
      admin.products.create(dish(category.id, shop.id)),
      admin.products.create(dish(category.id, shop.id)),
      admin.products.create(dish(category.id, shop.id, 450)),
    ]);
    const [main, other, dessert] = made.map(
      ({ data }) => data?.variants[0]?.id ?? "",
    );
    expectDefined(main);
    expectDefined(other);
    expectDefined(dessert);
    const { data: menu, error } = await admin.products.create({
      kind: "BUNDLE",
      status: "PUBLISHED",
      taxRate: null,
      translations: translated(`menu ${randomLowerString(8)}`),
      images: [{ position: 0, file: file(PHOTO) }],
      variants: [
        {
          names: named("midi"),
          prices: [{ storeId: shop.id, amount: 1590 }],
          slots: [
            {
              quantity: 1,
              options: [
                {
                  variantId: main,
                  surcharges: [{ storeId: shop.id, amount: 0 }],
                },
                {
                  variantId: other,
                  surcharges: [{ storeId: shop.id, amount: 200 }],
                },
              ],
            },
            { quantity: 1, options: [{ variantId: dessert }] },
          ],
        },
      ],
    });
    expect(error).toBeNull();
    expect(menu).toMatchObject({ kind: "BUNDLE", taxRate: null });
    const { data: read } = await admin.products.get(menu?.id ?? "", {
      locale: LOCALE,
    });
    expect(read?.kind === "BUNDLE" && read.variants[0]?.slots).toHaveLength(2);
  });

  test("a change that names what is gone lists every problem, and saves nothing", async () => {
    const { admin, owner, shop } = await openBackOffice(["catalog:write"]);
    const category = await createTestCategory({
      testDb,
      organizationId: owner.organizationId,
    });
    const { data: made } = await admin.products.create(
      dish(category.id, shop.id),
    );
    expectDefined(made);
    const { error } = await admin.products.update(made.id, made.version, {
      status: "DRAFT",
      variants: { delete: [Bun.randomUUIDv7()] },
      images: { delete: [Bun.randomUUIDv7()] },
    });
    expect(error?.code).toBe("PATCH_REJECTED");
    const problems =
      error?.code === "PATCH_REJECTED" ? error.details.problems : [];
    expect(problems.map(({ code }) => code).sort()).toEqual([
      "PRODUCT_IMAGE_NOT_FOUND",
      "PRODUCT_VARIANT_NOT_FOUND",
    ]);
    expect(problems.map((problem) => messageOf(problem, "fr")).sort()).toEqual([
      "Une image de ce produit n’existe plus. Rechargez la page.",
      "Une variante de ce produit n’existe plus. Rechargez la page.",
    ]);
    const { data: read } = await admin.products.get(made.id, {
      locale: LOCALE,
    });
    expect(read).toMatchObject({ status: "PUBLISHED", version: made.version });
  });

  test("several products change at once, and one is deleted", async () => {
    const { admin, owner, shop } = await openBackOffice(["catalog:write"]);
    const category = await createTestCategory({
      testDb,
      organizationId: owner.organizationId,
    });
    const { data: made } = await admin.products.create(
      dish(category.id, shop.id),
    );
    expectDefined(made);
    const { data: changed, error } = await admin.products.updateMany({
      products: [{ id: made.id, version: made.version, status: "ARCHIVED" }],
    });
    expect(error).toBeNull();
    expect(changed?.count).toBe(1);
    expect((await admin.products.delete(made.id)).error).toBeNull();
    const { error: gone } = await admin.products.get(made.id, {
      locale: LOCALE,
    });
    expect(gone).toMatchObject({ status: 404, code: "PRODUCT_NOT_FOUND" });
  });
});

describe.concurrent("the gallery from a back-office", () => {
  test("photos are added, moved and removed in one change of the store", async () => {
    const { admin, shop } = await openBackOffice(["gallery:write"]);
    const caption = (text: string) => [{ locale: LOCALE, caption: text }];
    const { data: hung, error } = await admin.stores.update(
      shop.id,
      shop.version,
      {
        gallery: {
          create: [
            {
              file: file(PHOTO),
              position: 0,
              translations: caption("La salle"),
            },
            {
              file: file(PHOTO),
              position: 1,
              translations: caption("Le four"),
            },
          ],
        },
      },
    );
    expect(error).toBeNull();
    expectDefined(hung);
    const [room, oven] = hung.gallery;
    expectDefined(room);
    expectDefined(oven);
    const { data: moved, error: notMoved } = await admin.stores.update(
      shop.id,
      hung.version,
      {
        gallery: {
          delete: [room.id],
          update: [{ id: oven.id, position: 0 }],
          create: [{ file: file(PHOTO), position: 1 }],
        },
      },
    );
    expect(notMoved).toBeNull();
    const { data: read } = await admin.stores.get(shop.id);
    expect(read?.version).toBe(moved?.version ?? 0);
    expect(read?.gallery).toHaveLength(2);
    expect(read?.gallery[0]?.id).toBe(oven.id);
  });

  test("a scope the site did not get is refused with 403, whatever the token", async () => {
    const { admin, shop } = await openBackOffice(["gallery:write"]);
    const refused = await Promise.all([
      admin.products.list({ locale: LOCALE }),
      admin.products.delete(Bun.randomUUIDv7()),
      admin.categories.count(),
    ]);
    for (const { error } of refused) {
      expect(error).toMatchObject({ status: 403, code: "INSUFFICIENT_SCOPE" });
    }
    const { admin: reader, shop: read } = await openBackOffice([
      "catalog:read",
    ]);
    expect((await reader.products.count()).error).toBeNull();
    const { error } = await reader.stores.update(read.id, read.version, {
      gallery: {},
    });
    expect(error).toMatchObject({ status: 403, code: "INSUFFICIENT_SCOPE" });
    const wider = { gallery: {}, name: "Renamed" };
    const { error: renamed } = await admin.stores.update(
      shop.id,
      shop.version,
      wider,
    );
    expect(renamed).toMatchObject({ status: 403, code: "INSUFFICIENT_SCOPE" });
  });
});

const openPlace = async (scopes: SiteScope[] = ["hours:write"]) => {
  const office = await openBackOffice(scopes);
  const { locations } = treaty(locationRouter, {
    headers: { cookie: office.owner.cookie },
  });
  const [place] = (await locations.get()).data ?? [];
  expectDefined(place);
  const { data: saved, error } = await locations({
    locationId: place.id,
  }).patch(
    { alertEmail: "cuisine@example.com" },
    { headers: { "x-version": place.version } },
  );
  expect(error).toBeNull();
  expectDefined(saved);
  const patch = async (body: FormData | string) => {
    const { data } = await locations({ locationId: place.id }).get();
    return await served(`${apiUrl}/locations/${place.id}`, {
      method: "PATCH",
      headers: {
        authorization: `Bearer ${office.tokens.accessToken}`,
        "x-version": String(data?.version),
        ...(typeof body === "string" && {
          "content-type": "application/json",
        }),
      },
      body,
    });
  };
  return { ...office, locations, patch, place: saved };
};

const MAY = "2099-05-04";
const JUNE = "2099-06-01";
const closed = (startsOn: string, endsOn = startsOn) => ({
  startsOn,
  endsOn,
  ranges: [],
});

describe.concurrent("the opening hours from a back-office", () => {
  test("the week changes, then an exception is made, changed and deleted, and customers read it", async () => {
    const { admin, place, shop } = await openPlace();
    const { data: listed, error: unlisted } = await admin.locations.list();
    expect(unlisted).toBeNull();
    expect(listed?.map(({ id }) => id)).toEqual([place.id]);
    expect(listed?.[0]?.updatedAt).toBeInstanceOf(Date);

    const { data: opened, error } = await admin.locations.update(
      place.id,
      place.version,
      { hours },
    );
    expect(error).toBeNull();
    expectDefined(opened);
    expect(opened).toMatchObject({ hours, missedPickups: [] });

    const { data: made } = await admin.locations.update(
      place.id,
      opened.version,
      {
        exceptions: {
          create: [{ ...closed(MAY, "2099-05-10"), label: "Congés" }],
        },
      },
    );
    const [holidays] = made?.exceptions ?? [];
    expectDefined(holidays);
    expect(holidays).toEqual({
      ...closed(MAY, "2099-05-10"),
      id: holidays.id,
      label: "Congés",
    });
    const { data: shown } = await treaty(api)
      .stores({ storeId: shop.id })
      .locations.get();
    expect(shown?.[0]?.exceptions.map(({ id }) => id)).toEqual([holidays.id]);

    const { data: shorter } = await admin.locations.update(
      place.id,
      made?.version ?? 0,
      { exceptions: { update: [{ id: holidays.id, endsOn: "2099-05-06" }] } },
    );
    expect(shorter?.exceptions[0]?.endsOn).toBe("2099-05-06");
    const { data: reopened } = await admin.locations.update(
      place.id,
      shorter?.version ?? 0,
      { exceptions: { delete: [holidays.id] } },
    );
    expect(reopened?.exceptions).toEqual([]);
    const { data: read } = await admin.locations.get(place.id);
    expect(read).toEqual(reopened);
  });

  test("the address told of the orders reaches the dashboard, never the site", async () => {
    const { admin, locations, place } = await openPlace();
    const answers = await Promise.all([
      admin.locations.list(),
      admin.locations.get(place.id),
      admin.locations.update(place.id, place.version, { hours }),
    ]);
    for (const { data, error } of answers) {
      expect(error).toBeNull();
      expect(JSON.stringify(data)).toContain(place.id);
      expect(JSON.stringify(data)).not.toContain("alertEmail");
    }
    const { data } = await locations({ locationId: place.id }).get();
    expect(data?.alertEmail).toBe("cuisine@example.com");
  });

  test("any other field is refused, alone or beside the hours, and so is hiding the place", async () => {
    const { locations, patch, place, shop } = await openPlace();
    const others = [
      { name: "Ailleurs" },
      { address: null },
      { pickup: null },
      { alertEmail: "voleur@example.com" },
      { stores: { remove: [shop.id] } },
    ];
    const refused = await Promise.all([
      ...others.flatMap((other) => [
        patch(JSON.stringify(other)),
        patch(JSON.stringify({ hours, ...other })),
        patch(JSON.stringify({ exceptions: {}, ...other })),
      ]),
      patch(JSON.stringify({ hours: null })),
      patch(JSON.stringify({ hours: null, exceptions: {} })),
    ]);
    const bodies = await Promise.all(
      refused.map((response) => response.json()),
    );
    for (const body of bodies) {
      expect(body).toMatchObject({ status: 403, code: "INSUFFICIENT_SCOPE" });
    }
    const form = new FormData();
    form.set("hours", "null");
    expect((await patch(form)).status).toBe(422);
    const { data } = await locations({ locationId: place.id }).get();
    expect(data).toEqual(place);
  });

  test("a site neither opens nor deletes a location, and one without the scope reads none", async () => {
    const [hoursOnly, menuOnly] = await Promise.all([
      openPlace(),
      openPlace(ALL),
    ]);
    const { locations } = treaty(locationRouter, {
      headers: { authorization: `Bearer ${hoursOnly.tokens.accessToken}` },
    });
    const refused = await Promise.all([
      locations.post({ name: "Ailleurs" }),
      locations({ locationId: hoursOnly.place.id }).delete(),
      menuOnly.admin.locations.list(),
      menuOnly.admin.locations.get(menuOnly.place.id),
      menuOnly.admin.locations.update(
        menuOnly.place.id,
        menuOnly.place.version,
        { hours },
      ),
      hoursOnly.admin.products.list({ locale: LOCALE }),
      hoursOnly.admin.inventories.list(),
      hoursOnly.admin.stores.list(),
      hoursOnly.admin.stores.update(hoursOnly.shop.id, hoursOnly.shop.version, {
        gallery: {},
      }),
    ]);
    for (const { error } of refused) {
      expect(error?.status).toBe(403);
      expect(JSON.stringify(error)).toContain("INSUFFICIENT_SCOPE");
    }
    const { data } = await hoursOnly.locations.get();
    expect(data).toEqual([hoursOnly.place]);
  });

  test("a stale version and the location of another merchant change nothing", async () => {
    const [mine, other] = await Promise.all([openPlace(), openPlace()]);
    const { error: stale } = await mine.admin.locations.update(
      mine.place.id,
      mine.place.version - 1,
      { hours },
    );
    expect(stale).toMatchObject({
      status: 409,
      code: "VERSION_CONFLICT",
      version: mine.place.version,
    });
    const foreign = await Promise.all([
      mine.admin.locations.get(other.place.id),
      mine.admin.locations.update(other.place.id, other.place.version, {
        hours,
      }),
    ]);
    for (const { error } of foreign) {
      expect(error).toMatchObject({ status: 404, code: "LOCATION_NOT_FOUND" });
    }
    const { data } = await other.locations.get();
    expect(data).toEqual([other.place]);
  });

  test("each refusal of an exception has its code and its phrase", async () => {
    const { admin, place } = await openPlace();
    const without = await admin.locations.update(place.id, place.version, {
      exceptions: { create: [closed(MAY)] },
    });
    expect(without.error?.code).toBe("HOURS_MISSING");
    const { data } = await admin.locations.update(place.id, place.version, {
      hours,
      exceptions: { create: [closed(MAY)] },
    });
    expectDefined(data);
    const change = (
      exceptions: Parameters<typeof admin.locations.update>[2]["exceptions"],
    ) => admin.locations.update(place.id, data.version, { exceptions });
    const day = (index: number) =>
      new Date(Date.UTC(2099, 6, 1 + index)).toISOString().slice(0, 10);
    const [overlap, dates, limit, gone] = await Promise.all([
      change({ create: [closed(MAY)] }),
      change({ create: [closed(JUNE, MAY)] }),
      change({
        create: Array.from({ length: MAX_EXCEPTIONS }, (_, index) =>
          closed(day(index)),
        ),
      }),
      change({
        create: [closed("2020-05-04")],
        delete: [Bun.randomUUIDv7()],
      }),
    ]);
    expect(overlap.error?.code).toBe("EXCEPTIONS_OVERLAP");
    expect(dates.error?.code).toBe("EXCEPTION_DATES");
    expect(limit.error?.code).toBe("EXCEPTION_LIMIT");
    const problems =
      gone.error?.code === "PATCH_REJECTED" ? gone.error.details.problems : [];
    expect(problems.map(({ code }) => code).sort()).toEqual([
      "EXCEPTION_NOT_FOUND",
      "EXCEPTION_PAST",
    ]);
    const refusals = [
      without.error,
      overlap.error,
      dates.error,
      limit.error,
      ...problems,
    ];
    for (const refusal of refusals) {
      expectDefined(refusal);
      for (const language of ["fr", "en"] as const) {
        expect(messageOf(refusal, language)).toBe(
          MESSAGES[language][refusal.code as Code],
        );
      }
    }
  });
});

describe("what the admin entry covers", () => {
  test("the scopes are the server's", () => {
    const scopes: readonly SiteScope[] = SITE_SCOPES;
    const back: readonly (typeof SITE_SCOPES)[number][] = scopes;
    expect(back).toEqual([...SITE_SCOPES]);
  });

  test("one method reaches each route open to a connected site, and nothing else", async () => {
    const calls: string[] = [];
    const admin = createRechopAdmin({
      accessToken: "token",
      apiUrl,
      fetch: Object.assign(
        async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
          const { method, url } = new Request(String(input), init);
          const path = new URL(url).pathname.slice(PREFIX.length);
          calls.push(`${method} ${path}`);
          return await Promise.resolve(Response.json({}));
        },
        { preconnect: fetch.preconnect },
      ),
    });
    const query = { locale: LOCALE };
    const reached = [
      admin.categories.count(),
      admin.categories.create({ translations: [] }),
      admin.categories.delete("id"),
      admin.categories.get("id"),
      admin.categories.list(query),
      admin.categories.update("id", 1, {}),
      admin.collections.get("id"),
      admin.collections.list(),
      admin.inventories.assembly("variantId"),
      admin.inventories.facets(),
      admin.inventories.get("id"),
      admin.inventories.levels("id"),
      admin.inventories.list(),
      admin.inventories.products("id"),
      admin.locales.list(),
      admin.locations.get("locationId"),
      admin.locations.list(),
      admin.locations.update("locationId", 1, {}),
      admin.products.bySlug("slug", query),
      admin.products.components({ q: "dal" }),
      admin.products.count(),
      admin.products.create(dish("id", "id")),
      admin.products.delete("id"),
      admin.products.facets(query),
      admin.products.get("id", query),
      admin.products.list(query),
      admin.products.picks("id", "optionId", query),
      admin.products.update("id", 1, {}),
      admin.products.updateMany({ products: [] }),
      admin.stores.get("storeId"),
      admin.stores.list(),
      admin.stores.update("storeId", 1, { gallery: {} }),
    ];
    await Promise.all(reached);
    const open = api.routes.flatMap(({ hooks, method, path }) =>
      (hooks.detail as { "x-site-domains"?: string[] } | undefined)?.[
        "x-site-domains"
      ]
        ? [`${method} ${path.replaceAll(":", "").replace(TRAILING_SLASH, "")}`]
        : [],
    );
    expect(calls.sort()).toEqual(open.sort());
  });
});
