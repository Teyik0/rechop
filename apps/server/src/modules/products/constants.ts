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

export const SHELF_LISTED = [
  "stockState",
  "stockDimension",
  "totalStock",
  "stockRatio",
] as const;

export const SHELF_BATCH = 500;
export const SHELF_START = "00000000-0000-0000-0000-000000000000";
export const SHELF_PAUSE_MS = 50;
export const SHELF_WAIT_MS = 300;

export const PRICE_LISTED = ["variantCount", "priceMin", "priceMax"] as const;
export const SEARCH_WORDS = /\s+/u;

export const PACK_CONFLICTS = {
  productInPack: "PRODUCT_IN_BUNDLE",
  itemUnpublished: "BUNDLE_COMPONENT_UNPUBLISHED",
  itemArchived: "BUNDLE_COMPONENT_ARCHIVED",
  itemUnpriced: "BUNDLE_COMPONENT_UNPRICED",
  stockInPack: "STOCK_IN_BUNDLE",
  collectionInPack: "COLLECTION_IN_BUNDLE",
} as const;
