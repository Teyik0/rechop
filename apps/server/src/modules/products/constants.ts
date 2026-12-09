export const RELINKED = Symbol("relinked");

export const MAX_RELINKS = 5;

export const NO_STOCK_LIMIT = 1_000_000_000_000;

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
