export const LOCATION_REFUSALS = {
  LOCATION_NAME_TAKEN: [
    "This name is taken",
    "Another location already has this name. Pick another one.",
  ],
  LAST_LOCATION: [
    "This is your only location",
    "Your organization keeps at least one location. Create another one first.",
  ],
  LAST_POOL_LOCATION: [
    "A stock pool sells from this location alone",
    "Give that pool another location first: ask the assistant to change the pool.",
  ],
  LOCATION_HOLDS_STOCK: [
    "This location still holds stock",
    "Transfer its stock to another location from Stocks, then delete it.",
  ],
  LOCATION_IN_USE: [
    "Orders reserved or shipped stock here",
    "It stays as their record. Ask the assistant to take it out of its stock pools instead.",
  ],
  LOCATION_LIMIT: [
    "No room for another location",
    "Your organization has reached its limit of locations.",
  ],
} as const;
