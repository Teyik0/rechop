import { editProblems } from "../../locales/helpers/translations";
import { priceEditProblems } from "../../price-lists/helpers/prices";
import type { PriceEdits } from "../../price-lists/model";
import {
  ProductImageNotFound,
  ProductStockNotFound,
  ProductVariantNotFound,
} from "../errors";
import type * as ProductModel from "../model";
import { unknownIds } from "./operations";
import type { Owner } from "./stock";
import { ownedBy } from "./stock";

export function referenceProblems(
  current: Owner &
    Pick<ProductModel.productResult, "translations" | "images" | "variants">,
  {
    iOps,
    stockOps,
    translations,
    vOps,
  }: {
    iOps?: ProductModel.imageOperations;
    stockOps?: ProductModel.inventoryOperations;
    translations?: ProductModel.productTranslationEdits;
    vOps?: {
      update?: { id: string; prices?: PriceEdits }[];
      delete?: string[];
    };
  },
) {
  const variants = unknownIds(current.variants, vOps);
  const images = unknownIds(current.images, iOps);
  const stocks = unknownIds(ownedBy(current), {
    update: stockOps?.update,
    delete: [...(stockOps?.delete ?? []), ...(stockOps?.release ?? [])],
  });
  return [
    ...(translations
      ? editProblems(
          { field: "translations", owner: "This product" },
          current.translations,
          translations,
        )
      : []),
    ...(variants.length ? [new ProductVariantNotFound(variants)] : []),
    ...priceEditProblems(current.variants, vOps?.update ?? []),
    ...(images.length ? [new ProductImageNotFound(images)] : []),
    ...(stocks.length ? [new ProductStockNotFound(stocks)] : []),
  ];
}
