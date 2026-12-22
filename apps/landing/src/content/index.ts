import type { SiteLocale } from "../lib/site";
import { en } from "./en";
import { fr } from "./fr";
import type { Content } from "./model";

export const CONTENT: Record<SiteLocale, Content> = { en, fr };
