import { PublishPriceRequired, PublishVariantsIndistinct } from "../errors";
import type { VariantState } from "./variants";

export function validatePublish({
  variants,
  inPack,
  categoryHasAttributes,
  label = "",
}: {
  categoryHasAttributes: boolean;
  inPack: boolean;
  label?: string;
  variants: VariantState[];
}) {
  if (!(
    inPack ||
    variants.some(({ prices }) =>
      Object.values(prices).some((amount) => amount > 0),
    )
  )) {
    return new PublishPriceRequired(
      `${label}Cannot publish: give a variant a price greater than 0 in a store, or put it in a pack first`,
    );
  }
  if (variants.length <= 1) {
    return;
  }
  if (!categoryHasAttributes) {
    return new PublishVariantsIndistinct(
      `${label}Cannot publish: category has no attributes, so product can only have 1 variant (found ${variants.length}). Multiple variants require attribute values to distinguish them.`,
    );
  }
  const bare = variants.filter(
    ({ attributeValueIds }) => !attributeValueIds.length,
  ).length;
  if (bare) {
    return new PublishVariantsIndistinct(
      `${label}Cannot publish: ${bare} variant(s) have no attribute values. Each variant must be distinguishable when product has multiple variants.`,
    );
  }
}
