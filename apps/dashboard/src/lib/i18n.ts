import { getLocale } from "@teyik0/furin";

import { baseLocale, isLocale, overwriteGetLocale } from "../paraglide/runtime";

overwriteGetLocale(() => {
  const locale = getLocale();
  return isLocale(locale) ? locale : baseLocale;
});
