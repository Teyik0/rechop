import { createContext, use } from "react";

import type { Locale } from "./auth-messages";

const LABELS = {
  en: {
    breadcrumb: "Breadcrumb",
    close: "Close",
    loading: "Loading",
    menu: "Menu",
    toggleMenu: "Toggle Menu",
  },
  fr: {
    breadcrumb: "Fil d’Ariane",
    close: "Fermer",
    loading: "Chargement",
    menu: "Menu",
    toggleMenu: "Afficher ou masquer le menu",
  },
} satisfies Record<Locale, Record<string, string>>;

export const UiLocale = createContext<Locale>("en");

export const useLabels = () => LABELS[use(UiLocale)];
