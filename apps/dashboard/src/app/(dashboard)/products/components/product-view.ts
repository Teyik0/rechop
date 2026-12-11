import type { languageCode } from "@rechop/server/modules/locales/model";
import { resolveProduct } from "@rechop/server/modules/locales/resolve";
import type * as ProductModel from "@rechop/server/modules/products/model";

export const productView = (
  product: ProductModel.singleResult,
  locale: languageCode,
) => resolveProduct(product, locale);

export type Product = ReturnType<typeof productView>;
