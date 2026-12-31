import type { Locale } from "./paraglide/runtime";

declare module "@teyik0/furin/routes" {
  interface Register {
    locale: Locale;
  }
}
