export const SITE_URL = "https://rechop.app";
export const SIGN_UP_URL = "https://dashboard.rechop.app/signup";
export const SIGN_IN_URL = "https://dashboard.rechop.app/signin";

export const LOCALES = ["en", "fr"] as const;
export type SiteLocale = (typeof LOCALES)[number];

export const LANGUAGES = [
  ["en", "English"],
  ["fr", "Français"],
] as const satisfies readonly (readonly [SiteLocale, string])[];
