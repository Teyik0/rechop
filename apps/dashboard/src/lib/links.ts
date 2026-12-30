import {
  ORGANIZATION_HEADER,
  ORGANIZATION_SLUG,
  RESERVED_SLUGS,
} from "@rechop/server/modules/organizations/constants";
import type { RoutePattern } from "@teyik0/furin/link";

import type { Locale } from "../paraglide/runtime";
import { getLocale, locales } from "../paraglide/runtime";

export const pageOf = (href: string) => {
  const { pathname } = new URL(href, "http://localhost");
  const page = pathname.indexOf("/", 1);
  return page === -1 ? "/" : pathname.slice(page);
};

const LOCALE = new RegExp(`^/(?:${locales.join("|")})(?=/)`, "u");
export const withoutLocale = (href: string) => href.replace(LOCALE, "");

export const localized = (page: string) => `/${getLocale()}${page}`;

type RootName<Pattern extends string> =
  Pattern extends `/${infer Name}/${string}`
    ? RootName<`/${Name}`>
    : Pattern extends `/:${string}` | "/"
      ? never
      : Pattern extends `/${infer Name}`
        ? Name
        : never;

const RESERVED: Record<Locale | RootName<RoutePattern>, true> = RESERVED_SLUGS;

const SCOPE = new RegExp(`^/(?<slug>${ORGANIZATION_SLUG})(?=/|$)`, "u");

export const organizationIn = (pathname: string) => {
  const slug = SCOPE.exec(withoutLocale(pathname))?.groups?.slug;
  return slug && !Object.hasOwn(RESERVED, slug) ? slug : undefined;
};

export const organizationHeaders = (
  organization: string | undefined,
): Record<string, string> =>
  organization ? { [ORGANIZATION_HEADER]: organization } : {};

export const organizationPage = (organization: string, page: string) =>
  `/${organization}${page === "/" ? "" : page}`;

export const screenOf = (href: string) =>
  pageOf(href).replace(SCOPE, "") || "/";

export const openPage = (page: string, { replace = false } = {}) =>
  window.location[replace ? "replace" : "assign"](localized(page));

export const pageUrl = (page: string) =>
  `${window.location.origin}${localized(page)}`;
