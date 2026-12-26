import "@teyik0/furin/server-only";
import { baseLocale, locales } from "../paraglide/runtime";
import { env } from "./env";

export const uiLanguages = env.FRENCH_UI === "1" ? locales : [baseLocale];
