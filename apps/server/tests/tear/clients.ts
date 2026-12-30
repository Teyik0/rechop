import type * as OrderModel from "@rechop/server/modules/orders/model";

import { testDb } from "./harness";

const { treaty } = await import("@elysia/eden");
const { categoryRouter } = await import("@rechop/server/modules/categories");
const { collectionRouter } = await import("@rechop/server/modules/collections");
const { discountRouter } = await import("@rechop/server/modules/discounts");
const { inventoryRouter } = await import("@rechop/server/modules/inventories");
const { localeRouter } = await import("@rechop/server/modules/locales");
const { locationRouter } = await import("@rechop/server/modules/locations");
const { organizationRouter } =
  await import("@rechop/server/modules/organizations");
const { ordersRouter } = await import("@rechop/server/modules/orders");
const { paymentRouter } = await import("@rechop/server/modules/payments");
const { productsRouter } = await import("@rechop/server/modules/products");
const { storeRouter } = await import("@rechop/server/modules/stores");
const { createMember, createSession, LOCALE, openPayments } =
  await import("../utils/helper");
const { signInShopper } = await import("../utils/shoppers");
const { setPlan } = await import("../utils/stores");

export const query = { query: { locale: LOCALE } };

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
    payments: treaty(paymentRouter, headers)["payment-account"],
    products: treaty(productsRouter, headers).products,
    stores: treaty(storeRouter, headers).stores,
  };
};
export type MerchantApi = ReturnType<typeof merchantApi>;

export const spiceWorldMerchant = async () => {
  const { cookie } = await createSession(testDb);
  return { cookie, api: merchantApi(cookie) };
};

export const newMerchant = async () => {
  const { cookie, organizationId } = await createMember(testDb);
  await setPlan(testDb, organizationId, "MAX");
  const account = await openPayments(testDb, { cookie, organizationId });
  return { account, cookie, organizationId, api: merchantApi(cookie) };
};

export interface Basket {
  discountCode?: string;
  items: OrderModel.cartItem[];
}

export const newShopper = async (
  shop: { id: string; origin: string },
  buyer?: string,
) => {
  const shopper = await signInShopper({
    buyer,
    origin: shop.origin,
    storeId: shop.id,
  });
  const basket: Basket = { items: [] };
  const post: typeof shopper.checkout.post = (body, options) =>
    shopper.checkout.post(
      {
        ...(basket.items.length && { items: basket.items }),
        ...(basket.discountCode && { discountCode: basket.discountCode }),
        ...body,
      },
      options,
    );
  return { ...shopper, basket, checkout: { ...shopper.checkout, post } };
};
export type Shopper = Awaited<ReturnType<typeof newShopper>>;
