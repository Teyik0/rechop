import {
  ORGANIZATION_HEADER,
  ORGANIZATION_PATH,
} from "@rechop/server/modules/organizations/constants";

import { getLocale, locales } from "../paraglide/runtime";

export const pageOf = (href: string) => {
  const { pathname } = new URL(href, "http://localhost");
  const page = pathname.indexOf("/", 1);
  return page === -1 ? "/" : pathname.slice(page);
};

const LOCALE = new RegExp(`^/(?:${locales.join("|")})(?=/)`, "u");
export const withoutLocale = (href: string) => href.replace(LOCALE, "");

export const localized = (page: string) => `/${getLocale()}${page}`;

const SCOPE = new RegExp(`^${ORGANIZATION_PATH}/([^/]+)(?=/|$)`, "u");

export const organizationIn = (pathname: string) =>
  SCOPE.exec(withoutLocale(pathname))?.[1];

export const organizationHeaders = (
  organization: string | undefined,
): Record<string, string> =>
  organization ? { [ORGANIZATION_HEADER]: organization } : {};

export const organizationPage = (organization: string, page: string) =>
  `${ORGANIZATION_PATH}/${organization}${page === "/" ? "" : page}`;

export const screenOf = (href: string) =>
  pageOf(href).replace(SCOPE, "") || "/";

export const openPage = (page: string, { replace = false } = {}) =>
  window.location[replace ? "replace" : "assign"](localized(page));

export const pageUrl = (page: string) =>
  `${window.location.origin}${localized(page)}`;
