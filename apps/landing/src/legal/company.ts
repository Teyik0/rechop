export const COMPANY = {
  legalNameWithEI: null,
  tradeName: "Rechop",
  siren: null,
  registry: null,
  address: null,
  phone: null,
  publisher: null,
  email: "contact@rechop.app",
  courtCity: null,
  effectiveOn: null,
} satisfies Record<string, string | null>;

export type Company = typeof COMPANY;

export const HOST = {
  name: "Hetzner Online GmbH",
  address: "Industriestr. 25, 91710 Gunzenhausen, Allemagne",
  addressEn: "Industriestr. 25, 91710 Gunzenhausen, Germany",
  phone: "+49 9831 505-0",
  url: "https://www.hetzner.com",
} as const;

export const missingIdentity = (company: Company = COMPANY) =>
  Object.entries(company)
    .filter(([, value]) => value === null)
    .map(([key]) => key);
