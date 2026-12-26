import { getLocale } from "../paraglide/runtime";

export const pageOf = (href: string) => {
  const { pathname } = new URL(href, "http://localhost");
  const page = pathname.indexOf("/", 1);
  return page === -1 ? "/" : pathname.slice(page);
};

export const localized = (page: string) => `/${getLocale()}${page}`;

export const pageUrl = (page: string) =>
  `${window.location.origin}${localized(page)}`;
