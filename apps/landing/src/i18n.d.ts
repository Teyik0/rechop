import type { SiteLocale } from "./lib/site";

declare module "@teyik0/furin/routes" {
  interface Register {
    locale: SiteLocale;
  }
}
