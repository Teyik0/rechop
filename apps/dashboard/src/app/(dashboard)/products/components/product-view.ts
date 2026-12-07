import { resolveProduct } from "@spice-world/server/modules/locales/resolve";
import type * as ProductModel from "@spice-world/server/modules/products/model";

export const productView = (
  product: ProductModel.productResult,
  locale: string,
) => resolveProduct(product, locale);

export type Product = ReturnType<typeof productView>;
