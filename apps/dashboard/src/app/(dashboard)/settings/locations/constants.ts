export const LOCATION_REFUSALS = {
  LOCATION_NAME_TAKEN: [
    "This name is taken",
    "Another location already has this name. Pick another one.",
  ],
  LAST_LOCATION: [
    "This is your only location",
    "Your organization keeps at least one location. Create another one first.",
  ],
  LAST_STORE_LOCATION: [
    "A store sells from this location alone",
    "Pick another location in Stock from, on the page of that store, then delete this one.",
  ],
  LOCATION_HOLDS_STOCK: [
    "This location still holds stock",
    "Transfer its stock to another location from Stocks, then delete it.",
  ],
  LOCATION_IN_USE: [
    "Orders reserved or shipped stock here",
    "It stays as their record. To stop selling from it, untick it in Stock from, on the page of its stores.",
  ],
  LOCATION_LIMIT: [
    "No room for another location",
    "Your organization has reached its limit of locations.",
  ],
} as const;
