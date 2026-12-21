import type { CURRENCIES } from "@rechop/server/modules/price-lists/constants";

export const HANDLE_CHECK_MS = 400;

export const MAX_HANDLE = 63;

export const COUNTRY_CURRENCIES: Record<string, (typeof CURRENCIES)[number]> = {
  CH: "CHF",
  GB: "GBP",
  LI: "CHF",
  US: "USD",
};
