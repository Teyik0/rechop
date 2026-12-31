import type { Company } from "./company";

export const LEGAL_DOCUMENTS = [
  "legal-notice",
  "terms",
  "dpa",
  "privacy",
  "subprocessors",
  "report",
] as const;

export type LegalDocument = (typeof LEGAL_DOCUMENTS)[number];

export interface LegalTexts {
  documents: Record<
    LegalDocument,
    { body: (company: Company) => string; title: string }
  >;
  effective: string;
  missing: string;
  nav: string;
  updated: (date: string) => string;
  version: (version: number) => string;
}

export const known = (value: string | null, label: string) =>
  value ?? `⟦${label}⟧`;
