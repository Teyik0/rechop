export const SITE_URL = "https://rechop.app";
export const SIGN_UP_URL = "https://dashboard.rechop.app/signup";
export const SIGN_IN_URL = "https://dashboard.rechop.app/signin";
export const CONTACT_EMAIL = "contact@rechop.app";
export const TEMPLATE_URL =
  "https://github.com/Teyik0/rechop/tree/main/examples/storefront";

export const LOCALES = ["en", "fr"] as const;
export type SiteLocale = (typeof LOCALES)[number];

export const LANGUAGES = [
  ["en", "English"],
  ["fr", "Français"],
] as const satisfies readonly (readonly [SiteLocale, string])[];

export const FILMS = {
  en: "https://media.rechop.app/film/rechop-en-258d3e79.mp4",
  fr: "https://media.rechop.app/film/rechop-fr-21d77b23.mp4",
} as const satisfies Record<SiteLocale, string>;
