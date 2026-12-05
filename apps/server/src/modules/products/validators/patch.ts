import type * as ProductModel from "../model";
import { validateImages } from "./images";
import { validateStockIds } from "./stock";
import { validateVariantIds } from "./variants";

export function validateOperations(
  current: ProductModel.productResult,
  {
    iOps,
    stockOps,
    vOps,
  }: {
    iOps?: ProductModel.imageOperations;
    stockOps?: ProductModel.inventoryOperations;
    vOps?: ProductModel.variantOperations;
  },
) {
  return (
    (iOps &&
      validateImages({ imagesOps: iOps, currentImages: current.images })) ??
    (vOps && validateVariantIds(current.variants, vOps)) ??
    (stockOps && validateStockIds(current, stockOps))
  );
}
