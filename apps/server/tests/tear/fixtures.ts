import type * as CartModel from "@rechop/server/modules/carts/model";
import type * as DiscountModel from "@rechop/server/modules/discounts/model";
import type * as ProductModel from "@rechop/server/modules/products/model";
import type * as StoreModel from "@rechop/server/modules/stores/model";

import type { MerchantApi, Shopper } from "./clients";
import { testDb } from "./harness";

const { originOf } = await import("@rechop/server/lib/hosts/origins");
const {
  FR_SHIPPING,
  file,
  LOCALE,
  named,
  ownStock,
  randomLowerString,
  shippingAddress,
  translated,
} = await import("../utils/helper");
const { serveDomains } = await import("../utils/stores");

// Builders for a host's open only: each throws, so a broken fixture fails the trial at once.
const failed = (what: string, error: { status: unknown; value: unknown }) =>
  new Error(`${what}: ${error.status} ${JSON.stringify(error.value)}`);

const image = `${import.meta.dir}/../public/cumin.webp`;

/** A name no other trial uses, words by default, "-" for a handle or a code: never sort or assert on it. */
export const uniqueName = (prefix: string, separator: " " | "-" = " ") =>
  `${prefix}${separator}${randomLowerString(8)}`;

const entries = (amounts: Record<string, number>) =>
  Object.entries(amounts).map(([storeId, amount]) => ({ storeId, amount }));

/** A store that ships to France, served on a host of its own. */
export const newShop = async (
  api: MerchantApi,
  o: Pick<Partial<StoreModel.postBody>, "prices" | "stockPoolId"> = {},
) => {
  const handle = uniqueName("shop", "-");
  const { data, error } = await api.stores.post({
    name: handle,
    handle,
    locales: [LOCALE],
    defaultLocale: LOCALE,
    currency: "EUR",
    shipping: FR_SHIPPING,
    ...o,
  });
  if (error) {
    throw failed("newShop", error);
  }
  const host = `${handle}.example.com`;
  await serveDomains(testDb, data.id, { add: [host] });
  return { id: data.id, origin: originOf(host), version: data.version };
};
export type Shop = Awaited<ReturnType<typeof newShop>>;

/** A product with one variant and its own stock, priced by store id. */
export const newSingle = async (
  api: MerchantApi,
  o: {
    prices: Record<string, number>;
    quantity: number;
    locationId?: string;
    status?: ProductModel.productStatus;
  },
) => {
  const category = await api.categories.post({
    translations: [{ locale: LOCALE, name: uniqueName("spices") }],
    file: file(image),
  });
  if (category.error) {
    throw failed("newSingle category", category.error);
  }
  const { data, error } = await api.products.post({
    translations: translated(uniqueName("spice")),
    status: o.status ?? "PUBLISHED",
    categoryId: category.data.id,
    images: [{ position: 0, file: file(image) }],
    ...(o.locationId && { locationId: o.locationId }),
    ...ownStock([
      {
        prices: entries(o.prices),
        inventory: { quantity: o.quantity },
        attributeValueIds: [],
      },
    ]),
  });
  if (error) {
    throw failed("newSingle", error);
  }
  const [variant] = data.kind === "SINGLE" ? data.variants : [];
  const inventoryId = variant?.stock?.[0]?.inventoryId;
  if (!(variant && inventoryId)) {
    throw new Error(`newSingle: no variant with stock in ${data.id}`);
  }
  return {
    productId: data.id,
    variantId: variant.id,
    inventoryId,
    version: data.version,
  };
};

/** A published pack of one variant; optionIds[slot][option] in the order sent. */
export const newPack = async (
  api: MerchantApi,
  o: {
    prices: Record<string, number>;
    slots: ProductModel.bundleVariantCreate["slots"];
  },
) => {
  const { data, error } = await api.products.post({
    kind: "BUNDLE",
    translations: translated(uniqueName("pack")),
    status: "PUBLISHED",
    images: [{ position: 0, file: file(image) }],
    variants: [
      { prices: entries(o.prices), names: named("duo"), slots: o.slots },
    ],
  });
  if (error) {
    throw failed("newPack", error);
  }
  const [variant] = data.kind === "BUNDLE" ? data.variants : [];
  if (!variant) {
    throw new Error(`newPack: no pack variant in ${data.id}`);
  }
  return {
    productId: data.id,
    variantId: variant.id,
    optionIds: variant.slots.map(({ options }) => options.map(({ id }) => id)),
    version: data.version,
  };
};

export const newDiscount = async (
  api: MerchantApi,
  body: DiscountModel.postBody,
) => {
  const { data, error } = await api.discounts.post(body);
  if (error) {
    throw failed("newDiscount", error);
  }
  return { id: data.id, version: data.version };
};

/** A percent off the whole order, with one code limited to usageLimit uses, offered by these stores. */
export const percentOff = (
  percent: number,
  o: { code: string; usageLimit?: number; storeIds: string[] },
): DiscountModel.postBody => ({
  kind: "PERCENT",
  percent,
  appliesTo: "ORDER",
  amounts: [],
  storeIds: o.storeIds,
  translations: [{ locale: LOCALE, name: o.code }],
  codes: { code: o.code, usageLimit: o.usageLimit },
});

/** Waits, at most 10 s, for the background recount of a store's shelf to end. */
export const waitForShelf = async (api: MerchantApi, storeId: string) => {
  for (let tries = 0; tries < 200; tries += 1) {
    // biome-ignore lint/performance/noAwaitInLoops: polls the recount the store started
    const { data, error } = await api.products.facets.get({
      query: { locale: LOCALE, storeId },
    });
    if (error) {
      throw failed("waitForShelf", error);
    }
    if (!data.preparing) {
      return;
    }
    await Bun.sleep(50);
  }
  throw new Error(`waitForShelf: store ${storeId} is still recounting`);
};

/** Adds the items to the shopper's cart, with a discount code when given. */
export const fillCart = async (
  shopper: Shopper,
  items: CartModel.itemsBody["items"],
  discountCode?: string,
) => {
  const { data, error } = await shopper.cart.patch(
    { items: { add: items }, ...(discountCode && { discountCode }) },
    { query: { locale: LOCALE } },
  );
  if (error) {
    throw failed("fillCart", error);
  }
  return data;
};

/** Replaces the shopper's cart with these items and checks out to France. */
export const placeOrder = async (
  shopper: Shopper,
  items: CartModel.itemsBody["items"],
) => {
  const { data, error } = await shopper.order({ items, shippingAddress });
  if (error) {
    throw failed("placeOrder", error);
  }
  if (!("order" in data)) {
    throw new Error(`placeOrder: no order in ${JSON.stringify(data)}`);
  }
  return data.order;
};
