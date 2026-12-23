import type { CURRENCIES } from "@rechop/server/modules/price-lists/constants";

export const COUNTRY_CURRENCIES: Record<string, (typeof CURRENCIES)[number]> = {
  CH: "CHF",
  GB: "GBP",
  LI: "CHF",
  US: "USD",
};
