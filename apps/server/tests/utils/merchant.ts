import { expect } from "bun:test";

import { treaty } from "@elysia/eden";
import type * as PriceListModel from "@rechop/server/modules/price-lists/model";
import { productsRouter } from "@rechop/server/modules/products";
import type * as ProductModel from "@rechop/server/modules/products/model";
import { storeRouter } from "@rechop/server/modules/stores";
import type * as StoreModel from "@rechop/server/modules/stores/model";

import type { TestDatabase } from "./db-manager";
import {
  createShop,
  createTestCategory,
  expectDefined,
  expectSingle,
  file,
  LOCALE,
  ownStock,
  randomLowerString,
  translated,
} from "./helper";

const image = `${import.meta.dir}/../public/cumin.webp`;

export const merchantTools = (
  testDb: TestDatabase,
  cookie: string,
  organizationId?: string,
) => {
  const member = { headers: { cookie } };
  const { products } = treaty(productsRouter, member);
  const { stores } = treaty(storeRouter, member);

  const createStore = (
    options: Pick<Partial<StoreModel.postBody>, "currency" | "prices"> = {},
  ) => createShop(cookie, options);

  const createProduct = async (
    prices: PriceListModel.priceEntry[],
    status: ProductModel.productStatus = "PUBLISHED",
  ) => {
    const category = await createTestCategory({ testDb, organizationId });
    const { data, error } = await products.post({
      translations: translated(`cumin ${randomLowerString(8)}`),
      status,
      categoryId: category.id,
      images: [{ position: 0, file: file(image) }],
      ...ownStock([
        { prices, inventory: { quantity: 10 }, attributeValueIds: [] },
      ]),
    });
    expect(error).toBeNull();
    expectSingle(data);
    const [variant] = data.variants;
    expectDefined(variant);
    return { product: data, variant };
  };

  const pricesOf = async (productId: string) => {
    const { data, error } = await products({ id: productId }).get({
      query: { locale: LOCALE },
    });
    expect(error).toBeNull();
    expectSingle(data);
    return data.variants[0]?.prices;
  };

  const editPrices = async (
    product: { id: string; version: number },
    variantId: string,
    prices: PriceListModel.PriceEdits,
  ) =>
    await products({ id: product.id }).patch(
      { variants: { update: [{ id: variantId, prices }] } },
      { headers: { "x-version": product.version } },
    );

  return { createProduct, createStore, editPrices, pricesOf, products, stores };
};
