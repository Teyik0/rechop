const LABEL = "[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?";

export const STORE_HANDLE = new RegExp(`^${LABEL}$`, "u");

export const RESERVED_HANDLES = [
  "api",
  "app",
  "dashboard",
  "shop",
  "ssh",
  "www",
] as const;

export const PREVIEW_MARK = "-pr-";

export const MAX_STORE_NAME = 100;

export const CONTACT_EMAIL =
  /^[\w.%+'-]+@(?:[A-Za-z0-9-]+\.)+[A-Za-z][A-Za-z0-9-]+$/u;

export const MAX_EMAIL_LENGTH = 254;

export const MAX_STORES = 50;

export const HOST_TTL_MS = 30_000;

export const CATALOG_CACHE = "public, max-age=60";

export const MAX_STORE_SITES = 10;

export const MAX_GALLERY_PHOTOS = 100;

export const MAX_CAPTION = 200;

export const PROOF_LABEL = "_rechop";
export const PROOF_DAYS = 7;
export const PROOF_UNREAD_DAYS = 14;
export const DNS_RETRY_MS = 60_000;

const PORT =
  "(?::(?:[1-9][0-9]{0,3}|[1-5][0-9]{4}|6[0-4][0-9]{3}|65[0-4][0-9]{2}|655[0-2][0-9]|6553[0-5]))?";

export const STORE_HOST = new RegExp(`^${LABEL}(?:\\.${LABEL})*${PORT}$`, "u");

const MAX_CACHE_TAG_LENGTH = 256;

export const MAX_HOST_LENGTH = MAX_CACHE_TAG_LENGTH - "host:".length;

export const LOOPBACK_NAME = "(?:localhost|127\\.0\\.0\\.1|.+\\.localhost)";

export const LOOPBACK_IP = "^127\\.0\\.0\\.1(?::|$)";

export const NUMERIC_HOST = "(?:^|\\.)(?:[0-9]+|0x[0-9a-f]*)(?::[0-9]+)?$";

export const ASSORTMENTS = ["ALL", "SELECTED"] as const;

export const MAX_ASSORTMENT_EDITS = 1000;

export const MAX_DELIVERY_DAYS = 90;

const WITHOUT_POSTAL_CODE = new Set(
  (
    "AE AG AO AW BF BI BJ BO BQ BS BW BZ CD CF CG CI CK CM CW DJ DM ER FJ GD GH GM " +
    "GQ GY HK JM KI KM KN KP ML MO MR MW NR NU QA RW SB SC SL SO SR ST SX SY TG TK TL " +
    "TO TV UG VU YE ZW"
  ).split(" "),
);

export const hasPostalCode = (country: string) =>
  !WITHOUT_POSTAL_CODE.has(country);

export const postalCodePattern = (country: string) => {
  if (country === "FR") {
    return String.raw`^\d{5}$`;
  }
  return hasPostalCode(country) ? String.raw`\S` : "";
};

export const COUNTRIES = [
  "AD",
  "AE",
  "AF",
  "AG",
  "AI",
  "AL",
  "AM",
  "AO",
  "AQ",
  "AR",
  "AS",
  "AT",
  "AU",
  "AW",
  "AX",
  "AZ",
  "BA",
  "BB",
  "BD",
  "BE",
  "BF",
  "BG",
  "BH",
  "BI",
  "BJ",
  "BL",
  "BM",
  "BN",
  "BO",
  "BQ",
  "BR",
  "BS",
  "BT",
  "BV",
  "BW",
  "BY",
  "BZ",
  "CA",
  "CC",
  "CD",
  "CF",
  "CG",
  "CH",
  "CI",
  "CK",
  "CL",
  "CM",
  "CN",
  "CO",
  "CR",
  "CU",
  "CV",
  "CW",
  "CX",
  "CY",
  "CZ",
  "DE",
  "DJ",
  "DK",
  "DM",
  "DO",
  "DZ",
  "EC",
  "EE",
  "EG",
  "EH",
  "ER",
  "ES",
  "ET",
  "FI",
  "FJ",
  "FK",
  "FM",
  "FO",
  "FR",
  "GA",
  "GB",
  "GD",
  "GE",
  "GF",
  "GG",
  "GH",
  "GI",
  "GL",
  "GM",
  "GN",
  "GP",
  "GQ",
  "GR",
  "GS",
  "GT",
  "GU",
  "GW",
  "GY",
  "HK",
  "HM",
  "HN",
  "HR",
  "HT",
  "HU",
  "ID",
  "IE",
  "IL",
  "IM",
  "IN",
  "IO",
  "IQ",
  "IR",
  "IS",
  "IT",
  "JE",
  "JM",
  "JO",
  "JP",
  "KE",
  "KG",
  "KH",
  "KI",
  "KM",
  "KN",
  "KP",
  "KR",
  "KW",
  "KY",
  "KZ",
  "LA",
  "LB",
  "LC",
  "LI",
  "LK",
  "LR",
  "LS",
  "LT",
  "LU",
  "LV",
  "LY",
  "MA",
  "MC",
  "MD",
  "ME",
  "MF",
  "MG",
  "MH",
  "MK",
  "ML",
  "MM",
  "MN",
  "MO",
  "MP",
  "MQ",
  "MR",
  "MS",
  "MT",
  "MU",
  "MV",
  "MW",
  "MX",
  "MY",
  "MZ",
  "NA",
  "NC",
  "NE",
  "NF",
  "NG",
  "NI",
  "NL",
  "NO",
  "NP",
  "NR",
  "NU",
  "NZ",
  "OM",
  "PA",
  "PE",
  "PF",
  "PG",
  "PH",
  "PK",
  "PL",
  "PM",
  "PN",
  "PR",
  "PS",
  "PT",
  "PW",
  "PY",
  "QA",
  "RE",
  "RO",
  "RS",
  "RU",
  "RW",
  "SA",
  "SB",
  "SC",
  "SD",
  "SE",
  "SG",
  "SH",
  "SI",
  "SJ",
  "SK",
  "SL",
  "SM",
  "SN",
  "SO",
  "SR",
  "SS",
  "ST",
  "SV",
  "SX",
  "SY",
  "SZ",
  "TC",
  "TD",
  "TF",
  "TG",
  "TH",
  "TJ",
  "TK",
  "TL",
  "TM",
  "TN",
  "TO",
  "TR",
  "TT",
  "TV",
  "TW",
  "TZ",
  "UA",
  "UG",
  "UM",
  "US",
  "UY",
  "UZ",
  "VA",
  "VC",
  "VE",
  "VG",
  "VI",
  "VN",
  "VU",
  "WF",
  "WS",
  "YE",
  "YT",
  "ZA",
  "ZM",
  "ZW",
] as const;

export const LAUNCH_STEPS = [
  "PRODUCT",
  "PRICE",
  "DELIVERY",
  "SELLER",
  "TEXTS",
  "PAYMENTS",
  "SITE",
] as const;

export const LAUNCH_DOERS = ["agent", "person"] as const;

export const LAUNCH_PLAN = {
  PRODUCT: { who: "agent", screen: "/products/new" },
  PRICE: { who: "agent", screen: "/products" },
  DELIVERY: { who: "agent", screen: "/settings/shipping" },
  SELLER: { who: "person", screen: "/settings/legal" },
  TEXTS: { who: "person", screen: "/settings/legal" },
  PAYMENTS: { who: "person", screen: "/settings" },
  SITE: { who: "agent", screen: "/settings/domains" },
} as const satisfies Record<
  (typeof LAUNCH_STEPS)[number],
  { who: (typeof LAUNCH_DOERS)[number]; screen: string }
>;
