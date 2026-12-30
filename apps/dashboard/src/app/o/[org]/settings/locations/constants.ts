import { m } from "../../../../../paraglide/messages";

export const LOCATION_TITLES: Partial<Record<string, () => string>> = {
  LAST_LOCATION: m.locations_last,
  LAST_STORE_LOCATION: m.locations_last_store,
  LOCATION_HOLDS_STOCK: m.locations_holds_stock,
  LOCATION_IN_USE: m.locations_in_use,
  LOCATION_LIMIT: m.locations_limit,
  LOCATION_NAME_TAKEN: m.locations_name_taken,
};
