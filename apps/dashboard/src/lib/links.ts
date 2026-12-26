import { getLocale, locales } from "../paraglide/runtime";

export const pageOf = (href: string) => {
  const { pathname } = new URL(href, "http://localhost");
  const page = pathname.indexOf("/", 1);
  return page === -1 ? "/" : pathname.slice(page);
};

const LOCALE = new RegExp(`^/(?:${locales.join("|")})(?=/)`, "u");
export const withoutLocale = (href: string) => href.replace(LOCALE, "");

export const localized = (page: string) => `/${getLocale()}${page}`;

export const pageUrl = (page: string) =>
  `${window.location.origin}${localized(page)}`;
