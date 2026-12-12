export const RELINKED = Symbol("relinked");

export const MAX_RELINKS = 5;

export const MAX_FILL_STEPS = 10_000;

export const LISTED = [
  "stockState",
  "stockDimension",
  "totalStock",
  "stockCount",
  "variantCount",
  "stockRatio",
] as const;

export const STORE_LISTED = [
  "stockState",
  "variantCount",
  "priceMin",
  "priceMax",
] as const;
export const SEARCH_WORDS = /\s+/u;

export const PACK_CONFLICTS = {
  productInPack: "PRODUCT_IN_BUNDLE",
  itemUnpublished: "BUNDLE_COMPONENT_UNPUBLISHED",
  itemArchived: "BUNDLE_COMPONENT_ARCHIVED",
  stockInPack: "STOCK_IN_BUNDLE",
  collectionInPack: "COLLECTION_IN_BUNDLE",
} as const;
