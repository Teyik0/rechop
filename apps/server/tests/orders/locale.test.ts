import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { PUBLIC_ORIGIN_HEADER } from "@rechop/server/client";
import { cartRouter } from "@rechop/server/modules/carts";
import { localeRouter } from "@rechop/server/modules/locales";
import type { languageCode } from "@rechop/server/modules/locales/model";
import { ordersRouter } from "@rechop/server/modules/orders";
import { and, eq } from "drizzle-orm";

import {
  attributeValueToProductVariantTable,
  attributeValueTranslationTable,
  discountTable,
  discountTranslationTable,
  localeTable,
  orderTable,
  productTranslationTable,
} from "../../drizzle/schema";
import { spiceWorldStoreId, testDb } from "../setup";
import {
  createSessionCookie,
  createTestCategory,
  createTestVariant,
  expectDefined,
  LOCALE,
  mockStripe,
  randomLowerString,
  shippingAddress,
  shopOrigin,
} from "../utils/helper";
import { serveLocales } from "../utils/stores";

const ENABLED = "en" as const;
const DISABLED = "de" as const;
const RETIRED = "es" as const;

const admin = treaty(localeRouter, {
  headers: { cookie: await createSessionCookie(testDb) },
});

const user = treaty(ordersRouter, {
  headers: {
    cookie: await createSessionCookie(testDb, "customer"),
    [PUBLIC_ORIGIN_HEADER]: shopOrigin,
  },
});
const shopper = treaty(cartRouter, {
  headers: {
    cookie: await createSessionCookie(testDb, "customer"),
    [PUBLIC_ORIGIN_HEADER]: shopOrigin,
  },
});

const translatedVariant = async (locale: languageCode = ENABLED) => {
  const variant = await createTestVariant(testDb);
  const category = await createTestCategory({
    testDb,
    attributeCount: 2,
    attributeValueCount: 1,
  });
  const values = category.attributes.flatMap((attribute) =>
    attribute.values.map((value) => ({
      attributeValueId: value.id,
      attributeId: attribute.id,
      fr: value.value,
      en: `value ${randomLowerString()}`,
    })),
  );
  const name = `product ${randomLowerString()}`;
  await testDb.db.transaction(async (tx) => {
    await tx.insert(attributeValueToProductVariantTable).values(
      values.map(({ attributeValueId }) => ({
        a: attributeValueId,
        b: variant.id,
      })),
    );
    await tx.insert(attributeValueTranslationTable).values(
      values.map(({ attributeValueId, attributeId, en }) => ({
        attributeValueId,
        attributeId,
        locale,
        value: en,
      })),
    );
    await tx.insert(productTranslationTable).values({
      productId: variant.productId,
      locale,
      searchConfig: "english",
      name,
      slug: name.replaceAll(" ", "-"),
      description: "translated for the checkout",
    });
  });
  const [fr] = await testDb.db
    .select({
      name: productTranslationTable.name,
      slug: productTranslationTable.slug,
    })
    .from(productTranslationTable)
    .where(
      and(
        eq(productTranslationTable.productId, variant.productId),
        eq(productTranslationTable.locale, LOCALE),
      ),
    );
  expectDefined(fr);
  const label = (language: "fr" | "en") =>
    values
      .toSorted((a, b) => a.attributeValueId.localeCompare(b.attributeValueId))
      .map((value) => value[language])
      .join(" · ");
  return { variant, fr, en: { name }, label };
};

describe.concurrent("checkout locale", () => {
  let stripe: Awaited<ReturnType<typeof mockStripe>>;

  beforeAll(async () => {
    stripe = await mockStripe();
    await testDb.db
      .insert(localeTable)
      .values([
        { code: ENABLED, searchConfig: "english", enabled: true },
        { code: DISABLED, searchConfig: "german", enabled: false },
        { code: RETIRED, searchConfig: "english", enabled: true },
      ])
      .onConflictDoNothing();
    await serveLocales(testDb, spiceWorldStoreId, [ENABLED]);
    const offers = await testDb.db
      .select({
        discountId: discountTable.id,
        organizationId: discountTable.organizationId,
      })
      .from(discountTable);
    await testDb.db.insert(discountTranslationTable).values(
      offers.map((offer) => ({
        ...offer,
        locale: ENABLED,
        name: "Free shipping",
      })),
    );
  });

  afterAll(() => {
    stripe.restore();
  });

  test("rejects a language that does not exist or is disabled", async () => {
    const { id: variantId } = await createTestVariant(testDb);
    const results = await Promise.all(
      (["nl", DISABLED] as const).map((locale) =>
        user.orders.checkout.post({
          items: [{ variantId, quantity: 1 }],
          shippingAddress,
          locale,
        }),
      ),
    );
    for (const { error } of results) {
      expect(error).toMatchObject({
        status: 404,
        value: { code: "LOCALE_NOT_AVAILABLE" },
      });
    }
  });

  test("keeps a language orders were placed in", async () => {
    const { variant } = await translatedVariant(RETIRED);
    const { status } = await user.orders.checkout.post({
      items: [{ variantId: variant.id, quantity: 1 }],
      shippingAddress,
      locale: RETIRED,
    });
    expect(status).toBe(201);
    const offline = await admin.locales({ code: RETIRED }).patch({
      enabled: false,
    });
    expect(offline.status).toBe(200);

    const { error } = await admin.locales({ code: RETIRED }).delete();
    expect(error).toMatchObject({
      status: 409,
      value: { code: "LOCALE_IN_USE" },
    });
    const [kept] = await testDb.db
      .select({ name: productTranslationTable.name })
      .from(productTranslationTable)
      .where(
        and(
          eq(productTranslationTable.productId, variant.productId),
          eq(productTranslationTable.locale, RETIRED),
        ),
      );
    expectDefined(kept);
  });

  test("rejects a code that is not a supported language", async () => {
    const { id: variantId } = await createTestVariant(testDb);
    const results = await Promise.all(
      ["FR", "fra", "zz", ""].map((locale) =>
        user.orders.checkout.post({
          items: [{ variantId, quantity: 1 }],
          shippingAddress,
          locale: locale as never,
        }),
      ),
    );
    expect(results.map(({ status }) => status)).toEqual([422, 422, 422, 422]);
  });

  test("snapshots the names in the checkout language and links the default slug", async () => {
    const { variant, fr, en, label } = await translatedVariant();
    const checkout = (locale: languageCode) =>
      user.orders.checkout.post({
        items: [{ variantId: variant.id, quantity: 1 }],
        shippingAddress,
        locale,
      });
    const [english, french] = await Promise.all([
      checkout(ENABLED),
      checkout(LOCALE),
    ]);
    expect(english.status).toBe(201);
    expect(french.status).toBe(201);
    expect(english.data?.order).toMatchObject({
      locale: ENABLED,
      items: [
        {
          productName: en.name,
          variantName: label("en"),
          productSlug: fr.slug,
        },
      ],
    });
    expect(french.data?.order).toMatchObject({
      locale: LOCALE,
      items: [
        {
          productName: fr.name,
          variantName: label("fr"),
          productSlug: fr.slug,
        },
      ],
    });
    const orderId = english.data?.order.id;
    expectDefined(orderId);
    const [stored] = await testDb.db
      .select({ locale: orderTable.locale })
      .from(orderTable)
      .where(eq(orderTable.id, orderId));
    expect(stored?.locale).toBe(ENABLED);
    const sessionOf = (id?: string) =>
      stripe.create.mock.calls
        .map(([params]) => params)
        .find((params) => params?.metadata?.orderId === id);
    expect(sessionOf(orderId)).toMatchObject({ locale: ENABLED });
    expect(JSON.stringify(sessionOf(orderId))).toContain(en.name);
    expect(sessionOf(french.data?.order.id)).toMatchObject({ locale: LOCALE });
  });

  test("reads the cart in the requested language and checks it out in it", async () => {
    const { variant, fr, en, label } = await translatedVariant();
    const { error } = await shopper
      .stores({ storeId: spiceWorldStoreId })
      .cart.patch(
        { items: { add: [{ variantId: variant.id, quantity: 1 }] } },
        { query: { locale: ENABLED } },
      );
    expect(error).toBeNull();
    const read = (locale: languageCode) =>
      shopper
        .stores({ storeId: spiceWorldStoreId })
        .cart.get({ query: { locale } });
    const [english, french, disabled] = await Promise.all([
      read(ENABLED),
      read(LOCALE),
      read(DISABLED),
    ]);
    expect(english.data?.lines).toMatchObject([
      { productName: en.name, variantName: label("en"), issue: null },
    ]);
    expect(french.data?.lines).toMatchObject([
      {
        productName: fr.name,
        productSlug: fr.slug,
        variantName: label("fr"),
        issue: null,
      },
    ]);
    expect(disabled.error).toMatchObject({
      status: 404,
      value: { code: "STORE_LOCALE_NOT_SERVED" },
    });
    const placed = await shopper.account.cart.checkout.post({
      shippingAddress,
      locale: ENABLED,
    });
    expect(placed.data?.order).toMatchObject({
      locale: ENABLED,
      items: [{ productName: en.name, variantName: label("en") }],
    });
  });

  test("quotes a guest cart in the requested language", async () => {
    const { variant, en, label } = await translatedVariant();
    const quote = (locale: languageCode) =>
      treaty(cartRouter)
        .stores({ storeId: spiceWorldStoreId })
        .cart.quote.post(
          { items: [{ variantId: variant.id, quantity: 1 }] },
          { query: { locale } },
        );
    const [english, disabled] = await Promise.all([
      quote(ENABLED),
      quote(DISABLED),
    ]);
    expect(english.data?.lines).toMatchObject([
      { productName: en.name, variantName: label("en"), issue: null },
    ]);
    expect(disabled.error).toMatchObject({
      status: 404,
      value: { code: "STORE_LOCALE_NOT_SERVED" },
    });
  });
});
