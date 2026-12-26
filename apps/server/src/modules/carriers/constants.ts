export const RELAY_COUNTRY = "FR";

export const RELAY_NETWORKS = ["MONDIAL_RELAY", "CHRONOPOST"] as const;

export const NETWORK_NAMES = {
  MONDIAL_RELAY: "Mondial Relay",
  CHRONOPOST: "Chronopost",
} as const satisfies Record<(typeof RELAY_NETWORKS)[number], string>;

export const CARRIER_ACCOUNT_STATUSES = ["ACTIVE", "REFUSED"] as const;

export const KEYS_TRIAL = { postalCode: "75001" };

export const FRENCH_MOBILE =
  "^(?:(?:\\+|00)33\\s?(?:\\(0\\)\\s?)?|0)[67](?:[\\s.-]?\\d{2}){4}$";
