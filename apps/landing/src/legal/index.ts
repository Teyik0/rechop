import type { SiteLocale } from "../lib/site";
import { en } from "./en";
import { fr } from "./fr";
import type { LegalTexts } from "./model";

export const LEGAL: Record<SiteLocale, LegalTexts> = { en, fr };
