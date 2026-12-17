import type { priceMap } from "../../price-lists/model";
import type * as ProductModel from "../model";
import { validatePublish } from "./publish";
import type { VariantCategory } from "./variants";
import { applyVariantOperations, validateVariants } from "./variants";

export function validateChange({
  product,
  category,
  categoryChanged,
  requestedStatus,
  inPack = false,
  vOps,
  label,
}: {
  category: VariantCategory;
  categoryChanged: boolean;
  inPack?: boolean;
  label?: string;
  product: {
    status: ProductModel.productStatus;
    variants: {
      id: string;
      prices: priceMap;
      attributeValues: { id: string }[];
    }[];
  };
  requestedStatus?: ProductModel.productStatus;
  vOps?: ProductModel.singleVariantOperations;
}) {
  const variants = applyVariantOperations(
    product.variants.map(({ id, prices, attributeValues }) => ({
      id,
      prices,
      attributeValueIds: categoryChanged
        ? []
        : attributeValues.map((value) => value.id),
    })),
    vOps,
  );
  const invalid =
    categoryChanged || vOps
      ? validateVariants({ category, variants, label })
      : undefined;
  if (
    invalid ||
    (requestedStatus ?? product.status) !== "PUBLISHED" ||
    !(requestedStatus || categoryChanged || vOps)
  ) {
    return invalid;
  }
  return validatePublish({
    variants,
    inPack,
    categoryHasAttributes: category.attributes.length > 0,
    label,
  });
}
