import { afterAll, beforeAll, describe, expect, test } from "bun:test";

import { treaty } from "@elysia/eden";
import { env } from "@rechop/server/lib/env";
import { originOf } from "@rechop/server/lib/hosts/origins";
import { categoryRouter } from "@rechop/server/modules/categories";
import { localeRouter } from "@rechop/server/modules/locales";
import { locationRouter } from "@rechop/server/modules/locations";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import { productsRouter } from "@rechop/server/modules/products";
import { storeRouter } from "@rechop/server/modules/stores";
import type * as StoreModel from "@rechop/server/modules/stores/model";

import { sellerTable } from "../drizzle/schema";
import { testDb } from "./setup";
import { guestAt, proveSite } from "./utils/guests";
import {
  business,
  createMember,
  createShop,
  createShopper,
  expectDefined,
  expectNoDrift,
  expectSingle,
  file,
  LOCALE,
  mockStripe,
  mockUtapi,
  named,
  openPayments,
  ownStock,
  pagesOf,
  randomLowerString,
  sendStripeEvent,
  termsIdOf,
  translated,
} from "./utils/helper";
import { hours, pickup, place } from "./utils/pickup-place";
import { serveDomains, setPlan } from "./utils/stores";

await mockUtapi();
const image = `${import.meta.dir}/public/cumin.webp`;

let stripe: Awaited<ReturnType<typeof mockStripe>>;

beforeAll(async () => {
  stripe = await mockStripe();
});

afterAll(async () => {
  stripe.restore();
  await expectNoDrift(testDb);
});

type Step = StoreModel.launchStep["what"];

const left = (launch: StoreModel.launch | null | undefined) =>
  launch?.steps.flatMap(({ done, what }) => (done ? [] : [what]));

const home = (postalCode = "75011"): OrderModel.deliveryChoice => ({
  method: "HOME",
  address: {
    name: "Camille Durand",
    line1: "12 rue Oberkampf",
    postalCode,
    city: "Paris",
    country: "FR",
  },
});

const newMerchant = async () => {
  const { cookie, organizationId } = await createMember(testDb);
  const headers = { headers: { cookie } };
  const shop = await createShop(cookie, { shipping: [] });
  const { stores } = treaty(storeRouter, headers);
  const { locations } = treaty(locationRouter, headers);
  const { products } = treaty(productsRouter, headers);
  const launch = async (storeId = shop.id) => {
    const { data, error } = await stores({ storeId }).launch.get();
    expect(error).toBeNull();
    expectDefined(data);
    return data;
  };
  const editStore = async (body: StoreModel.patchBody) => {
    const { data: current } = await stores({ storeId: shop.id }).get();
    expectDefined(current);
    const { error } = await stores({ storeId: shop.id }).patch(body, {
      headers: { "x-version": current.version },
    });
    expect(error).toBeNull();
  };
  const editLocation = async (
    body: Parameters<ReturnType<typeof locations>["patch"]>[0],
  ) => {
    const [locationId] = shop.locations;
    expectDefined(locationId);
    const { data: current } = await locations({ locationId }).get();
    expectDefined(current);
    const { error } = await locations({ locationId }).patch(body, {
      headers: { "x-version": current.version },
    });
    expect(error).toBeNull();
  };
  const addProduct = async () => {
    const { data: category } = await treaty(
      categoryRouter,
      headers,
    ).categories.post({
      translations: named(`épices ${randomLowerString(8)}`),
      file: file(image),
    });
    expectDefined(category);
    const { data, error } = await products.post({
      translations: translated(`cumin ${randomLowerString(8)}`),
      status: "PUBLISHED",
      categoryId: category.id,
      ...ownStock([
        {
          prices: [{ storeId: shop.id, amount: 500 }],
          sku: crypto.randomUUID(),
          inventory: { quantity: 50 },
          attributeValueIds: [],
        },
      ]),
      images: [{ position: 0, file: file(image) }],
    });
    expect(error).toBeNull();
    expectSingle(data);
    const [variant] = data.variants;
    expectDefined(variant);
    const edit = async (
      body: Parameters<ReturnType<typeof products>["patch"]>[0],
    ) => {
      const { data: current } = await products({ id: data.id }).get({
        query: { locale: LOCALE },
      });
      expectDefined(current);
      const { error: refused } = await products({ id: data.id }).patch(body, {
        headers: { "x-version": current.version },
      });
      expect(refused).toBeNull();
    };
    return { categoryId: category.id, edit, variantId: variant.id };
  };
  const speakEnglish = async ({
    categoryId,
    edit,
  }: Awaited<ReturnType<typeof addProduct>>) => {
    const languages = treaty(localeRouter, headers);
    expect((await languages.locales.post({ code: "en" })).error).toBeNull();
    await edit({
      translations: {
        create: [{ locale: "en", name: "cumin", description: "Ground cumin" }],
      },
    });
    const { categories } = treaty(categoryRouter, headers);
    const { data: category } = await categories({ id: categoryId }).get();
    expectDefined(category);
    const translatedCategory = await categories({ id: categoryId }).patch(
      { translations: { create: [{ locale: "en", name: "spices" }] } },
      { headers: { "x-version": category.version } },
    );
    expect(translatedCategory.error).toBeNull();
    const live = await languages.locales({ code: "en" }).patch({
      enabled: true,
    });
    expect(live.error).toBeNull();
  };
  const sell = async (version: number, seller: Partial<typeof business>) =>
    await testDb.db.insert(sellerTable).values({
      ...business,
      ...seller,
      id: Bun.randomUUIDv7(),
      organizationId,
      version,
    });
  return {
    addProduct,
    cookie,
    editLocation,
    editStore,
    launch,
    organizationId,
    sell,
    shop,
    speakEnglish,
  };
};

type Merchant = Awaited<ReturnType<typeof newMerchant>>;

const checkouts = (
  { shop }: Pick<Merchant, "shop">,
  variantId: string,
  site: string,
) => {
  const guest = guestAt(shop.id);
  const pickupTime = async () => {
    const { data } = await guest.cart.quote.post(
      { items: [{ variantId, quantity: 1 }] },
      { query: { locale: LOCALE } },
    );
    const [at] = data?.pickupLocations.at(0)?.times.slice(-1) ?? [];
    return at ?? new Date();
  };
  const collect = async (): Promise<OrderModel.deliveryChoice> => {
    const [locationId] = shop.locations;
    expectDefined(locationId);
    return { method: "PICKUP", locationId, at: await pickupTime() };
  };
  const asGuest = async (
    delivery: OrderModel.deliveryChoice,
    locale: "en" | "fr" = LOCALE,
    pages = pagesOf(site),
  ) => {
    const { error } = await guest.checkout.post(
      {
        ...pages,
        delivery,
        termsId: await termsIdOf(shop.id, locale),
        guest: {
          email: `guest-${randomLowerString(12)}@example.com`,
          name: "Camille Durand",
          items: [{ variantId, quantity: 1 }],
        },
      },
      { query: { locale } },
    );
    return error?.value;
  };
  return { asGuest, collect };
};

const codeOf = (refusal: unknown) =>
  (refusal as { code?: string } | undefined)?.code ?? "PLACED";

describe.concurrent("Launch status", () => {
  test("a new store lists every step as left, and a store of another merchant is not found", async () => {
    const merchant = await newMerchant();
    const launch = await merchant.launch();
    const screen = (path: string) => new URL(path, env.DASHBOARD_URL).href;
    expect(launch).toEqual({
      ready: false,
      steps: [
        { what: "PRODUCT", who: "agent", url: screen("/products/new") },
        { what: "PRICE", who: "agent", url: screen("/products") },
        { what: "DELIVERY", who: "agent", url: screen("/settings/shipping") },
        { what: "SELLER", who: "person", url: screen("/settings/legal") },
        { what: "TEXTS", who: "person", url: screen("/settings/legal") },
        { what: "PAYMENTS", who: "person", url: screen("/settings") },
        { what: "SITE", who: "agent", url: screen("/settings/domains") },
      ].map((step) => ({ ...step, done: false }) as StoreModel.launchStep),
      missingTexts: [
        { kind: "TERMS", locale: LOCALE },
        { kind: "PRIVACY", locale: LOCALE },
      ],
    });

    const other = await createMember(testDb);
    const { error } = await treaty(storeRouter, {
      headers: { cookie: other.cookie },
    })
      .stores({ storeId: merchant.shop.id })
      .launch.get();
    expect(error).toMatchObject({
      status: 404,
      value: { code: "STORE_NOT_FOUND" },
    });
  });

  test("each step left is the refusal of a checkout, with and without an account, and a store that collects only needs no rate", async () => {
    const merchant = await newMerchant();
    const { shop } = merchant;
    const product = await merchant.addProduct();
    expect(left(await merchant.launch())).toEqual([
      "DELIVERY",
      "SELLER",
      "TEXTS",
      "PAYMENTS",
      "SITE",
    ]);
    await openPayments(testDb, merchant);
    expect(left(await merchant.launch())).toEqual(["DELIVERY", "SITE"]);
    const local = checkouts(
      merchant,
      product.variantId,
      "http://localhost:5173",
    );
    expect(codeOf(await local.asGuest(home()))).toBe("COUNTRY_NOT_SHIPPED");

    await merchant.editLocation({ address: place, hours, pickup });
    expect(left(await merchant.launch())).toEqual(["SITE"]);
    expect(codeOf(await local.asGuest(await local.collect()))).toBe("PLACED");
    const unproven = checkouts(
      merchant,
      product.variantId,
      `https://${shop.handle}.example.org`,
    );
    expect(codeOf(await unproven.asGuest(await unproven.collect()))).toBe(
      "RETURN_URL_NOT_ALLOWED",
    );

    const site = await proveSite({
      organizationId: merchant.organizationId,
      storeId: shop.id,
    });
    const served = `${shop.handle}.example.com`;
    await serveDomains(testDb, shop.id, { add: [served] });
    const ready = await merchant.launch();
    expect(ready).toMatchObject({ ready: true, missingTexts: [] });
    const online = checkouts(merchant, product.variantId, site.origin);
    const shopper = await createShopper(testDb);
    const customer = await shopper.shopAt(originOf(served), shop.id);
    const refusals = async (
      delivery?: OrderModel.deliveryChoice,
      locale: "en" | "fr" = LOCALE,
    ) => {
      const to = delivery ?? (await online.collect());
      const guest = codeOf(await online.asGuest(to, locale));
      const { error } = await customer.order({
        items: [{ variantId: product.variantId, quantity: 1 }],
        delivery: to,
        locale,
      });
      return [guest, codeOf(error?.value)];
    };
    const expectLeft = async (steps: Step[], code: string) => {
      expect(left(await merchant.launch())).toEqual(steps);
      expect(await refusals()).toEqual([code, code]);
    };
    await expectLeft([], "PLACED");

    await product.edit({ status: "DRAFT" });
    await expectLeft(["PRODUCT", "PRICE"], "VARIANT_NOT_AVAILABLE");
    await product.edit({ status: "PUBLISHED" });
    await expectLeft([], "PLACED");

    await merchant.editStore({ assortment: "SELECTED" });
    await expectLeft(["PRODUCT", "PRICE"], "VARIANT_NOT_AVAILABLE");
    await merchant.editStore({ assortment: "ALL" });

    await merchant.editLocation({ pickup: null });
    await expectLeft(["DELIVERY"], "PICKUP_NOT_OFFERED");
    expect(await refusals(home())).toEqual([
      "COUNTRY_NOT_SHIPPED",
      "COUNTRY_NOT_SHIPPED",
    ]);
    await merchant.editStore({
      shipping: { create: [{ country: "FR", amount: 500, maxDays: 3 }] },
    });
    expect(left(await merchant.launch())).toEqual([]);
    expect(await refusals(home())).toEqual(["PLACED", "PLACED"]);
    await merchant.editLocation({ pickup });

    await merchant.sell(2, {
      vatExempt: false,
      vatNumber: `FR44${business.siren}`,
      address: { ...business.address, postalCode: "97400" },
    });
    expect(left(await merchant.launch())).toEqual(["SELLER"]);
    expect(await refusals(home())).toEqual([
      "STORE_NOT_READY",
      "STORE_NOT_READY",
    ]);
    await merchant.sell(3, {
      vatExempt: false,
      vatNumber: `FR44${business.siren}`,
    });
    await expectLeft([], "PLACED");
    const collected = await online.collect();
    await merchant.editLocation({
      address: { ...place, postalCode: "97400", city: "Saint-Denis" },
    });
    expect(left(await merchant.launch())).toEqual(["DELIVERY"]);
    expect(await refusals(home())).toEqual([
      "SHIPPING_VAT_NOT_COMPUTED",
      "SHIPPING_VAT_NOT_COMPUTED",
    ]);
    expect(await refusals(collected)).toEqual([
      "PICKUP_VAT_NOT_COMPUTED",
      "PICKUP_VAT_NOT_COMPUTED",
    ]);
    await merchant.editLocation({ address: place });

    await merchant.speakEnglish(product);
    await merchant.editStore({ locales: { add: ["en"] } });
    const english = await merchant.launch();
    expect(left(english)).toEqual(["TEXTS"]);
    expect(english.missingTexts).toEqual([
      { kind: "TERMS", locale: "en" },
      { kind: "PRIVACY", locale: "en" },
    ]);
    expect(await refusals(undefined, "en")).toEqual([
      "STORE_NOT_READY",
      "STORE_NOT_READY",
    ]);
    expect(await refusals()).toEqual(["PLACED", "PLACED"]);
    await merchant.editStore({ locales: { remove: ["en"] } });

    const account = await testDb.db.query.paymentAccount.findFirst({
      columns: { stripeAccountId: true },
      where: {
        organizationId: merchant.organizationId,
        replacedAt: { isNull: true },
      },
    });
    expectDefined(account);
    const { status } = await sendStripeEvent({
      type: "account.application.deauthorized",
      account: account.stripeAccountId,
      object: { object: "application", id: "ca_rechop" },
    });
    expect(status).toBe(200);
    await expectLeft(["PAYMENTS"], "PAYMENTS_NOT_READY");
  });

  test("each store of a merchant has its own list", async () => {
    const merchant = await newMerchant();
    await setPlan(testDb, merchant.organizationId, "MAX");
    await merchant.addProduct();
    await openPayments(testDb, merchant);
    await merchant.editLocation({ address: place, hours, pickup });
    await serveDomains(testDb, merchant.shop.id, {
      add: [`${merchant.shop.handle}.example.com`],
    });
    const second = await createShop(merchant.cookie, {
      prices: { shareWith: merchant.shop.id },
    });
    expect((await merchant.launch()).ready).toBe(true);
    expect(left(await merchant.launch(second.id))).toEqual(["SITE"]);
  });
});
