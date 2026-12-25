export const LEGAL_FORMS = [
  "EI",
  "EURL",
  "SARL",
  "SASU",
  "SAS",
  "SA",
  "SNC",
  "EARL",
  "GAEC",
  "SCEA",
] as const;

export const DEMO_SIREN = "000000000";

export const MISSING_TO_SELL = ["SELLER", "VAT", "TERMS", "PRIVACY"] as const;

export const LEGAL_TEXT_KINDS = ["TERMS", "PRIVACY"] as const;

export const MAX_LEGAL_TEXT = 50_000;

export const PRINTED =
  "\\t\\n\\r -~\\u00a0-\\u02e9\\u0300-\\u034f\\u0370-\\u0525\\u0531-\\u0556\\u0559-\\u055f\\u0561-\\u0587\\u1e00-\\u1efb\\u1f00-\\u1ffe\\u2000-\\u2065\\u2070-\\u20b5\\u20bd\\u2100-\\u2109\\u210b-\\u2149\\u2190-\\u2311\\u2500-\\u269c\\u2713-\\u2717\\ufb00-\\ufb06\\ufe0f";
