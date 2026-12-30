import type { languageCode } from "@rechop/server/modules/locales/model";
import { resolveProduct } from "@rechop/server/modules/locales/resolve";
import * as ProductModel from "@rechop/server/modules/products/model";
import { t } from "elysia";

import { formatCount } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";

export const productView = (
  product: ProductModel.singleResult,
  locale: languageCode,
) => resolveProduct(product, locale);

export type Product = ReturnType<typeof productView>;

export const productText = t.Object(
  {
    name: t.With(ProductModel.productTranslation.properties.name, {
      error: () => m.rules_product_name(),
    }),
    description: t.With(
      ProductModel.productTranslation.properties.description,
      {
        error: () =>
          m.rules_description({
            max: formatCount(ProductModel.MAX_DESCRIPTION),
          }),
      },
    ),
  },
  { additionalProperties: false },
);
