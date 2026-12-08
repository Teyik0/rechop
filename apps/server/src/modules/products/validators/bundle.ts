import { InvalidBundle } from "../errors";
import type * as ProductModel from "../model";

export function validateBundle(
  kind: ProductModel.productKind,
  { create = [], update = [] }: ProductModel.variantOperations = {},
) {
  if (
    kind === "STANDARD" &&
    [...create, ...update].some(({ items }) => items)
  ) {
    return new InvalidBundle(
      "Only the variants of a bundle hold items: create the product with kind BUNDLE",
    );
  }
  if (kind === "BUNDLE" && create.some(({ items }) => !items)) {
    return new InvalidBundle(
      "Each variant of a bundle holds at least one item",
    );
  }
}
