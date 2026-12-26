import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { legalRouter } from "@rechop/server/modules/legal";
import type * as LegalModel from "@rechop/server/modules/legal/model";
import type { languageCode } from "@rechop/server/modules/locales/model";

import { spiceWorldStoreId, testDb } from "./setup";
import {
  business,
  createMember,
  createSession,
  createShop,
  enableTwoFactor,
  expectDefined,
  LOCALE,
} from "./utils/helper";

const FIRST = { headers: { "x-version": 0 } };
const VAT_NUMBER = `FR44${business.siren}`;
const charging = { ...business, vatExempt: false, vatNumber: VAT_NUMBER };

const as = (cookie: string) => treaty(legalRouter, { headers: { cookie } });

const merchant = async () => {
  const { cookie, organizationId } = await createMember(testDb);
  return { cookie, organizationId, seller: as(cookie).seller };
};

const joinAsMember = async (organizationId: string) => {
  const { auth } = await import("@rechop/server/plugins/auth.plugin");
  const { userId, cookie } = await createSession(testDb, "customer");
  await auth.api.addMember({
    body: { userId, organizationId, role: "member" },
  });
  await enableTwoFactor(testDb, userId);
  await auth.api.setActiveOrganization({
    body: { organizationId },
    headers: new Headers({ cookie }),
  });
  return as(cookie);
};

const versionsOf = async (organizationId: string) =>
  await testDb.db.query.seller.findMany({
    where: { organizationId },
    orderBy: { version: "asc" },
  });

describe.concurrent("Legal identity", () => {
  test("is filled in once by an owner, then replaced at its version", async () => {
    const { organizationId, seller } = await merchant();
    const absent = await seller.get();
    expect(absent.error).toMatchObject({
      status: 404,
      value: { code: "SELLER_NOT_FOUND" },
    });

    const first = await seller.put(business, FIRST);
    expect(first.data).toMatchObject({ ...business, version: 1 });

    const renamed = { ...business, legalName: "Maison Renommée" };
    const second = await seller.put(renamed, { headers: { "x-version": 1 } });
    expect(second.data).toMatchObject({ ...renamed, version: 2 });
    expectDefined(second.data);
    expect((await seller.get()).data).toEqual(second.data);
    const again = await seller.put(renamed, { headers: { "x-version": 2 } });
    expect(again.data).toEqual(second.data);
    expect(await versionsOf(organizationId)).toMatchObject([
      { legalName: business.legalName, version: 1 },
      { legalName: "Maison Renommée", version: 2 },
    ]);
  });

  test("refuses a write that did not see the last one, a second first write included", async () => {
    const { seller } = await merchant();
    const both = await Promise.all([
      seller.put(business, FIRST),
      seller.put(business, FIRST),
    ]);
    expect(both.map(({ status }) => status).toSorted()).toEqual([200, 409]);
    await seller.put(
      { ...business, legalName: "Maison Renommée" },
      { headers: { "x-version": 1 } },
    );
    const stale = await seller.put(business, { headers: { "x-version": 1 } });
    expect(stale.error).toMatchObject({
      status: 409,
      value: { code: "VERSION_CONFLICT", version: 2 },
    });
  });

  test("answers 404 to a versioned write of an identity never filled in", async () => {
    const { organizationId, seller } = await merchant();
    const { error } = await seller.put(business, {
      headers: { "x-version": 1 },
    });
    expect(error?.status).toBe(404);
    expect(await versionsOf(organizationId)).toEqual([]);
  });

  test("a member reads it but only an owner writes it", async () => {
    const { organizationId, seller } = await merchant();
    await seller.put(business, FIRST);
    const { seller: member } = await joinAsMember(organizationId);
    expect((await member.get()).data?.siren).toBe(business.siren);
    const { error } = await member.put(
      { ...business, legalName: "Autre" },
      { headers: { "x-version": 1 } },
    );
    expect(error).toMatchObject({
      status: 403,
      value: { code: "SELLER_OWNER_REQUIRED" },
    });
    expect(await versionsOf(organizationId)).toMatchObject([business]);
  });

  test("stays with its merchant", async () => {
    const [owner, other] = await Promise.all([merchant(), merchant()]);
    await owner.seller.put(business, FIRST);
    expect((await other.seller.get()).error?.status).toBe(404);
    await other.seller.put({ ...business, legalName: "Voisin" }, FIRST);
    expect((await owner.seller.get()).data?.legalName).toBe(business.legalName);
  });

  test.each<[string, Partial<LegalModel.sellerBody>, string]>([
    ["a mistyped SIREN", { siren: "732829321" }, "does not exist"],
    ["the SIREN of the demo", { siren: "000000000" }, "does not exist"],
    ["a SIREN with spaces", { siren: "732 829 320" }, "without spaces"],
    ["a phone without digits", { phone: "......" }, "phone number"],
    [
      "a null byte in the address",
      { address: { ...business.address, city: "a\u0000b" } },
      "Enter the city",
    ],
    [
      "a name the PDF cannot print",
      { legalName: "王商店" },
      "Latin letters only",
    ],
    [
      "a VAT number with a wrong key",
      { vatExempt: false, vatNumber: `FR00${business.siren}` },
      "not the one of this SIREN",
    ],
    ["a company without capital", { shareCapital: null }, "share capital"],
    ["a sole trader with capital", { legalForm: "EI" }, "has no share capital"],
    ["VAT without a number", { vatExempt: false }, "VAT number"],
    [
      "the VAT number of another business",
      { vatExempt: false, vatNumber: "FR40303265045" },
      "not the one of this SIREN",
    ],
    [
      "a business overseas that charges VAT",
      {
        vatExempt: false,
        vatNumber: VAT_NUMBER,
        address: { ...business.address, postalCode: "97400" },
      },
      "mainland France only",
    ],
  ])("refuses %s", async (_, change, detail) => {
    const { organizationId, seller } = await merchant();
    const { error } = await seller.put({ ...business, ...change }, FIRST);
    expect(error?.status).toBe(422);
    expect(error?.value).toMatchObject({
      detail: expect.stringContaining(detail),
    });
    expect(await versionsOf(organizationId)).toEqual([]);
  });

  test("accepts a sole trader without capital, a business that charges VAT, and one overseas that does not", async () => {
    const [trader, company, island] = await Promise.all([
      merchant(),
      merchant(),
      merchant(),
    ]);
    const overseas = {
      ...business,
      address: { ...business.address, postalCode: "97400" },
    };
    expect((await island.seller.put(overseas, FIRST)).data).toMatchObject(
      overseas,
    );
    const sole = { ...business, legalForm: "EI" as const, shareCapital: null };
    expect((await trader.seller.put(sole, FIRST)).data).toMatchObject(sole);
    expect((await company.seller.put(charging, FIRST)).data).toMatchObject(
      charging,
    );
  });
});

describe.concurrent("Public legal notice", () => {
  const legalOf = async (storeId: string, locale: languageCode = LOCALE) =>
    await treaty(legalRouter)
      .stores({ storeId })
      .legal.get({ query: { locale } });

  test("shows every store's visitor who sells, without a version", async () => {
    const { cookie, seller } = await merchant();
    const shop = await createShop(cookie);
    const before = await legalOf(shop.id);
    expect(before.data).toEqual({ seller: null, terms: null, privacy: null });
    await seller.put(business, FIRST);
    const after = await legalOf(shop.id);
    expect(after.data?.seller).toEqual(business);
  });

  test("shows Spice World as the invented business it is, and its texts as a demonstration", async () => {
    const { data } = await legalOf(spiceWorldStoreId);
    expect(data).toMatchObject({
      seller: { siren: "000000000", vatExempt: true },
      terms: { text: expect.stringContaining("Texte de démonstration") },
      privacy: { text: expect.stringContaining("Texte de démonstration") },
    });
  });
});
