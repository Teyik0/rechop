export const RELINKED = Symbol("relinked");

export const MAX_RELINKS = 5;

export const MAX_FILL_STEPS = 10_000;

export const LISTED = [
  "stockState",
  "stockDimension",
  "totalStock",
  "stockCount",
  "variantCount",
  "priceMin",
  "priceMax",
  "stockRatio",
] as const;
export const SEARCH_WORDS = /\s+/u;
