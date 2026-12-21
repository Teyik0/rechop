import { testDb } from "./harness";

const { treaty } = await import("@elysia/eden");
const { PUBLIC_ORIGIN_HEADER } = await import("@rechop/server/client");
const { categoryRouter } = await import("@rechop/server/modules/categories");
const { collectionRouter } = await import("@rechop/server/modules/collections");
const { discountRouter } = await import("@rechop/server/modules/discounts");
const { inventoryRouter } = await import("@rechop/server/modules/inventories");
const { localeRouter } = await import("@rechop/server/modules/locales");
const { locationRouter, stockPoolRouter } =
  await import("@rechop/server/modules/locations");
const { organizationRouter } =
  await import("@rechop/server/modules/organizations");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { productsRouter } = await import("@rechop/server/modules/products");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { createMember, createSession, LOCALE, shopperAt } =
  await import("../utils/helper");

/** The locale every shopper route of the suites is read in. */
export const query = { query: { locale: LOCALE } };

/** The admin routes a member calls, each at its root (`api.orders({ id }).get()`). */
export const merchantApi = (cookie: string) => {
  const headers = { headers: { cookie } };
  return {
    categories: treaty(categoryRouter, headers).categories,
    collections: treaty(collectionRouter, headers).collections,
    discounts: treaty(discountRouter, headers).discounts,
    inventories: treaty(inventoryRouter, headers).inventories,
    locales: treaty(localeRouter, headers).locales,
    locations: treaty(locationRouter, headers).locations,
    organization: treaty(organizationRouter, headers).organization,
    orders: treaty(ordersRouter, headers).orders,
    pools: treaty(stockPoolRouter, headers)["stock-pools"],
    products: treaty(productsRouter, headers).products,
    stores: treaty(storeRouter, headers).stores,
  };
};
export type MerchantApi = ReturnType<typeof merchantApi>;

/** An owner of the Spice World organization, which the migrations create with its location and pool. */
export const spiceWorldMerchant = async () => {
  const { cookie } = await createSession(testDb);
  return { cookie, api: merchantApi(cookie) };
};

/** The owner of a new organization of its own. */
export const newMerchant = async () => {
  const { cookie, organizationId } = await createMember(testDb);
  return { cookie, organizationId, api: merchantApi(cookie) };
};

/** A signed-in customer of one store, reached from that store's origin. */
export const newShopper = async (shop: { id: string; origin: string }) => {
  const { userId, cookie } = await createSession(testDb, "customer");
  const headers = { cookie, [PUBLIC_ORIGIN_HEADER]: shop.origin };
  return { userId, cookie, ...(await shopperAt(headers, shop.id)) };
};
export type Shopper = Awaited<ReturnType<typeof newShopper>>;

let ips = 0;
/** A new client address for each call: Better Auth rate limits its routes by IP. */
export const nextIp = () => {
  ips += 1;
  return `198.51.${Math.floor(ips / 254) % 256}.${(ips % 254) + 1}`;
};
