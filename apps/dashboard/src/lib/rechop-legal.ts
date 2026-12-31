import { getLocale } from "../paraglide/runtime";

const SITE = "https://rechop.app";

export const rechopLegal = (page: "dpa" | "privacy" | "terms") =>
  `${SITE}/${getLocale()}/${page}`;
