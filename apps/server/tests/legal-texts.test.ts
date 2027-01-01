import { describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { legalRouter } from "@rechop/server/modules/legal";
import type * as LegalModel from "@rechop/server/modules/legal/model";
import type { languageCode } from "@rechop/server/modules/locales/model";
import { ordersRouter } from "@rechop/server/modules/orders";
import { eq } from "drizzle-orm";

import {
  discountTable,
  discountTranslationTable,
  legalTextTable,
  localeTable,
  orderTable,
  productTranslationTable,
  sellerTable,
} from "../drizzle/schema";
import { spiceWorldStoreId, testDb } from "./setup";
import { sentEmails, unreachable } from "./utils/auth-services";
import { APP_ROLE } from "./utils/db-manager";
import {
  business,
  createMember,
  createSession,
  createShop,
  createTestVariant,
  delivery,
  enableTwoFactor,
  expectDefined,
  LOCALE,
  mockStripe,
  publishTexts,
  randomLowerString,
  sessionEvent,
  termsIdOf,
} from "./utils/helper";
import { createShopper } from "./utils/shoppers";
import { serveLocales } from "./utils/stores";

const as = (cookie: string) =>
  treaty(legalRouter, { headers: { cookie } })["legal-texts"];

const terms = (text: string, locale: languageCode = LOCALE) => ({
  kind: "TERMS" as const,
  locale,
  text,
});

const at = (version: number) => ({ headers: { "x-version": version } });

const merchant = async () => {
  const { cookie, organizationId } = await createMember(testDb);
  return { cookie, organizationId, texts: as(cookie) };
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
  return { texts: as(cookie) };
};

const holds = (attachment: { content: string } | undefined, text: string) =>
  Buffer.from(attachment?.content ?? "", "base64").includes(
    Buffer.from(text, "utf16le").swap16(),
  );

describe.concurrent("Legal texts", () => {
  test("each publication adds a version, and the last one applies to every store", async () => {
    const { cookie, texts } = await merchant();
    const shop = await createShop(cookie);
    const legal = async () =>
      (
        await treaty(legalRouter)
          .stores({ storeId: shop.id })
          .legal.get({ query: { locale: LOCALE } })
      ).data;
    expect(await legal()).toEqual({ seller: null, terms: null, privacy: null });

    const first = await texts.post(
      terms("  ## Prix\r\n\r\nEn euros.  "),
      at(0),
    );
    expect(first.data).toMatchObject({
      version: 1,
      text: "## Prix\n\nEn euros.",
    });
    const second = await texts.post(terms("Nouvelles conditions."), at(1));
    expectDefined(first.data);
    expectDefined(second.data);
    expect(second.data.version).toBe(2);
    expect(await legal()).toMatchObject({
      terms: { id: second.data.id, version: 2, text: "Nouvelles conditions." },
      privacy: null,
    });
    expect((await texts({ id: first.data.id }).get()).data).toEqual(first.data);
    expect((await texts.get()).data).toMatchObject({
      texts: [{ id: second.data.id, kind: "TERMS", locale: LOCALE }],
      missing: [{ kind: "PRIVACY", locale: LOCALE }],
    });
  });

  test("the same text publishes nothing, a stale or doubled publication is refused", async () => {
    const { organizationId, texts } = await merchant();
    const both = await Promise.all([
      texts.post(terms("Première version."), at(0)),
      texts.post(terms("Autre première version."), at(0)),
    ]);
    expect(both.map(({ status }) => status).toSorted()).toEqual([200, 409]);
    const published = both.find(({ data }) => data)?.data;
    expectDefined(published);
    const again = await texts.post(terms(published.text), at(1));
    expect(again.data).toEqual(published);
    const refused = await Promise.all(
      [0, 2].map((version) => texts.post(terms("Trop tard."), at(version))),
    );
    for (const { error } of refused) {
      expect(error).toMatchObject({
        status: 409,
        value: { code: "VERSION_CONFLICT", version: 1 },
      });
    }
    expect(
      await testDb.db.$count(
        legalTextTable,
        eq(legalTextTable.organizationId, organizationId),
      ),
    ).toBe(1);
  });

  test("a member reads them, only an owner publishes, and no other merchant sees them", async () => {
    const [owner, stranger] = await Promise.all([merchant(), merchant()]);
    const { data: published } = await owner.texts.post(terms("À nous."), at(0));
    expectDefined(published);
    const { texts: member } = await joinAsMember(owner.organizationId);
    expect((await member.get()).data?.texts).toHaveLength(1);
    expect((await member.post(terms("Autre."), at(1))).error).toMatchObject({
      status: 403,
      value: { code: "SELLER_OWNER_REQUIRED" },
    });
    expect((await stranger.texts.get()).data?.texts).toEqual([]);
    expect(
      (await stranger.texts({ id: published.id }).get()).error,
    ).toMatchObject({
      status: 404,
      value: { code: "LEGAL_TEXT_NOT_FOUND" },
    });
  });

  test("refuses a language the merchant does not have, and a text the PDF cannot print", async () => {
    const { texts } = await merchant();
    const { error } = await texts.post(terms("Условия продажи.", "ru"), at(0));
    expect(error).toMatchObject({
      status: 422,
      value: { code: "LEGAL_TEXT_LOCALE_UNKNOWN" },
    });
    const unprintable = await Promise.all(
      [
        "",
        " \n ",
        "شروط البيع",
        "販売条件",
        "a\u0000b",
        "Merci 😀",
        "Retours ❌",
        "a".repeat(300),
      ].map((text) => texts.post(terms(text), at(0))),
    );
    expect(unprintable.map(({ status }) => status)).toEqual(
      new Array(8).fill(422),
    );
  });

  test.each(["LegalText", "Seller", "TermsAcceptance"])(
    "a row of %s can be neither changed nor deleted by the API",
    async (table) => {
      const [rights] = await testDb.db.execute(`select
        has_table_privilege('${APP_ROLE}', '"${table}"', 'insert') as add,
        has_table_privilege('${APP_ROLE}', '"${table}"', 'update') as edit,
        has_any_column_privilege('${APP_ROLE}', '"${table}"', 'update') as edit_column,
        has_table_privilege('${APP_ROLE}', '"${table}"', 'delete') as remove`);
      expect(rights).toEqual({
        add: true,
        edit: false,
        edit_column: false,
        remove: false,
      });
    },
  );
});

describe("Terms accepted at checkout", () => {
  const buy = async (
    variantId: string,
    body: { locale?: languageCode; termsId?: string } = {},
  ) => {
    const shopper = await createShopper(testDb);
    return await shopper.order({
      items: [{ variantId, quantity: 1 }],
      delivery,
      ...body,
    });
  };

  const placeOrder = async (body?: { termsId: string }) => {
    const { id } = await createTestVariant(testDb, { price: 800 });
    return await buy(id, body);
  };

  const publish = async (
    kind: LegalModel.kind,
    locale: languageCode,
    text: string,
  ) => {
    const { cookie } = await createMember(testDb, "shop");
    const texts = as(cookie);
    const listed = (await texts.get()).data?.texts.find(
      (one) => one.kind === kind && one.locale === locale,
    );
    const { data } = await texts.post(
      { kind, locale, text },
      at(listed?.version ?? 0),
    );
    expectDefined(data);
    return data;
  };

  test.serial(
    "refuses the terms of yesterday, the privacy policy and another language",
    async () => {
      const old = await termsIdOf(spiceWorldStoreId);
      const { id: current } = await publish(
        "TERMS",
        LOCALE,
        `Conditions ${randomLowerString()}`,
      );
      const privacy = await publish(
        "PRIVACY",
        LOCALE,
        `Vie privée ${randomLowerString()}`,
      );
      const before = await testDb.db.$count(orderTable);
      const english = await termsIdOf(spiceWorldStoreId, "en");
      for (const termsId of [old, privacy.id, english, Bun.randomUUIDv7()]) {
        // biome-ignore lint/performance/noAwaitInLoops: One shopper at a time.
        const { error } = await placeOrder({ termsId });
        expect(error).toMatchObject({
          status: 409,
          value: { code: "TERMS_CHANGED", termsId: current },
        });
      }
      expect(await testDb.db.$count(orderTable)).toBe(before);
    },
  );

  test.serial(
    "keeps the accepted version and the delivery time, and shows them on the Stripe page",
    async () => {
      const stripe = await mockStripe();
      const accepted = await termsIdOf(spiceWorldStoreId);
      stripe.create.mockClear();
      const { data, error } = await placeOrder({ termsId: accepted });
      expect(error).toBeNull();
      expectDefined(data);
      expect(data.order).toMatchObject({ termsId: accepted, maxDays: 30 });
      expect(
        await testDb.db.query.order.findFirst({
          columns: { termsId: true, maxDays: true },
          where: { id: data.order.id },
        }),
      ).toEqual({ termsId: accepted, maxDays: 30 });
      const message = JSON.stringify(stripe.create.mock.calls.at(-1));
      for (const part of [
        "Vendu par Spice World (boutique de démonstration) (SIREN",
        "30 jours",
        "/fr/terms)",
        "/fr/privacy)",
      ]) {
        expect(message).toContain(part);
      }
    },
  );

  test.serial(
    "refuses checkout only in the language that lacks a text",
    async () => {
      const locale: languageCode = "de";
      const { cookie, organizationId } = await createMember(testDb, "shop");
      await testDb.db.insert(localeTable).values({
        organizationId,
        code: locale,
        searchConfig: "german",
        enabled: true,
      });
      await serveLocales(testDb, spiceWorldStoreId, [locale]);
      expect((await as(cookie).get()).data?.missing).toEqual([
        { kind: "TERMS", locale },
        { kind: "PRIVACY", locale },
      ]);
      const variant = await createTestVariant(testDb);
      const name = `kurkuma ${randomLowerString()}`;
      await testDb.db.insert(productTranslationTable).values({
        productId: variant.productId,
        locale,
        searchConfig: "german",
        name,
        slug: name.replace(" ", "-"),
        description: "aus Indien",
      });
      const offers = await testDb.db
        .select({
          discountId: discountTable.id,
          organizationId: discountTable.organizationId,
        })
        .from(discountTable);
      await testDb.db
        .insert(discountTranslationTable)
        .values(offers.map((offer) => ({ ...offer, locale, name: "Gratis" })));
      const refused = await buy(variant.id, { locale });
      expect(refused.error).toMatchObject({
        status: 409,
        value: { code: "STORE_NOT_READY", missing: ["TERMS", "PRIVACY"] },
      });
      expect((await buy(variant.id)).error).toBeNull();
      await publishTexts(cookie, locale);
      expect((await as(cookie).get()).data?.missing).toEqual([]);
      expect((await buy(variant.id, { locale })).error).toBeNull();
    },
  );

  test.serial(
    "the confirmation carries the terms the customer accepted and the business that sold, whatever changed since",
    async () => {
      await mockStripe();
      const { data } = await placeOrder();
      expectDefined(data);
      const { order } = data;
      expect(order.placedBy).toBeNull();
      const { cookie } = await createMember(testDb, "shop");
      const placed = treaty(ordersRouter, { headers: { cookie } }).orders({
        id: order.id,
      });
      const email = (await placed.get()).data?.customer.email;
      expectDefined(email);
      unreachable.add(email);
      expect(
        (await sessionEvent("checkout.session.completed", order)).status,
      ).toBe(500);
      unreachable.delete(email);
      const { version } = await publish(
        "TERMS",
        LOCALE,
        `Conditions d’après ${randomLowerString()}`,
      );
      const { seller } = treaty(legalRouter, { headers: { cookie } });
      const { data: sold } = await seller.get();
      expectDefined(sold);
      const renamed = await seller.put(
        { ...business, legalName: "Repreneur" },
        at(sold.version),
      );
      expect(renamed.error).toBeNull();
      expectDefined(renamed.data);
      try {
        expect((await placed.emails.post()).error).toBeNull();
      } finally {
        await testDb.db
          .delete(sellerTable)
          .where(eq(sellerTable.id, renamed.data.id));
      }
      const [sent, ...more] = sentEmails.filter(
        ({ key, to }) => to.includes(email) && key?.includes(order.id),
      );
      expect(more).toEqual([]);
      expectDefined(sent);
      expect(sent.attachments?.map(({ filename }) => filename)).toEqual([
        "conditions-generales-de-vente.pdf",
        "formulaire-de-retractation.pdf",
      ]);
      const [accepted, form] = sent.attachments ?? [];
      expect(
        Buffer.from(form?.content ?? "", "base64")
          .subarray(0, 5)
          .toString(),
      ).toBe("%PDF-");
      expect(holds(accepted, `Version ${version - 1} du`)).toBe(true);
      expect(holds(accepted, `Version ${version} du`)).toBe(false);
      for (const text of [
        "Spice World (boutique de démonstration)",
        "30 jours",
        "8,00",
        `/fr/withdrawal?order=${order.number}"`,
      ]) {
        expect(sent.html.replaceAll("<!-- -->", "")).toContain(text);
      }
      expect(sent.html).not.toContain("Repreneur");
      expect(holds(form, "Repreneur")).toBe(false);
    },
  );
});
