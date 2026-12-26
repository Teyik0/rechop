import type {
  LEGAL_FORMS,
  LEGAL_TEXT_KINDS,
} from "@rechop/server/modules/legal/constants";

export const FORM_LABELS: Record<(typeof LEGAL_FORMS)[number], string> = {
  EI: "Sole trader (EI, micro-entreprise)",
  EURL: "EURL",
  SARL: "SARL",
  SASU: "SASU",
  SAS: "SAS",
  SA: "SA",
  SNC: "SNC",
  EARL: "EARL",
  GAEC: "GAEC",
  SCEA: "SCEA",
};

export const VAT_CHOICES = [
  { value: "EXEMPT", label: "No, franchise en base" },
  { value: "CHARGED", label: "Yes, we charge VAT" },
];

export const CASH_REGISTER_RULE =
  "https://bofip.impots.gouv.fr/bofip/10691-PGP.html";

export const CAPITAL = /^[1-9]\d{0,8}$/u;

export const VAT_NUMBER = /^FR\d{11}$/u;

export const LEGAL_TEXTS = [
  { kind: "TERMS", path: "terms", title: "Terms of Sale" },
  { kind: "PRIVACY", path: "privacy", title: "Privacy Policy" },
] as const satisfies {
  kind: (typeof LEGAL_TEXT_KINDS)[number];
  path: string;
  title: string;
}[];

export const DRAFT_NOTICE =
  "Rechop wrote this draft from your business and from French law. No lawyer has reviewed it: have yours read it before you publish, since you answer for what it says.";

export const TERMS_NOTICE =
  " If you sell on your own site, check section 5: your site must show a link to withdraw online, and the terms must say where.";
