import { expect } from "bun:test";

import { treaty } from "@elysia/eden";
import { categoryRouter } from "@rechop/server/modules/categories";
import { productsRouter } from "@rechop/server/modules/products";

import { testDb } from "../setup";
import {
  createMember,
  createShop,
  expectDefined,
  expectSingle,
  file,
  mockUtapi,
  named,
  ownStock,
  randomLowerString,
  translated,
} from "./helper";

await mockUtapi();
const image = `${import.meta.dir}/../public/cumin.webp`;

export const foreignProduct = async (
  name = `cumin ${randomLowerString(8)}`,
  quantity = 1,
) => {
  const { cookie, organizationId } = await createMember(testDb);
  const headers = { headers: { cookie } };
  const shop = await createShop(cookie);
  const { data: category, error: refused } = await treaty(
    categoryRouter,
    headers,
  ).categories.post({
    translations: named(`épices ${randomLowerString(8)}`),
    file: file(image),
  });
  expect(refused).toBeNull();
  expectDefined(category);
  const { data, error } = await treaty(productsRouter, headers).products.post({
    translations: translated(name),
    status: "PUBLISHED",
    categoryId: category.id,
    ...ownStock([
      {
        prices: [{ storeId: shop.id, amount: 500 }],
        sku: crypto.randomUUID(),
        inventory: { quantity },
        attributeValueIds: [],
      },
    ]),
    images: [{ position: 0, file: file(image) }],
  });
  expect(error).toBeNull();
  expectSingle(data);
  const [variant] = data.variants;
  expectDefined(variant);
  return {
    cookie,
    organizationId,
    product: data,
    shop,
    storeId: shop.id,
    variantId: variant.id,
  };
};
