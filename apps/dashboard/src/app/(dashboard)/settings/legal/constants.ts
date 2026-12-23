import type { LEGAL_FORMS } from "@rechop/server/modules/seller/constants";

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

export const CAPITAL = /^[1-9]\d{0,8}$/u;

export const VAT_NUMBER = /^FR\d{11}$/u;
