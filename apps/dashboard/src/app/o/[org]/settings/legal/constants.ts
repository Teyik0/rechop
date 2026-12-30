import type {
  LEGAL_FORMS,
  LEGAL_TEXT_KINDS,
} from "@rechop/server/modules/legal/constants";

import { m } from "../../../../../paraglide/messages";

export const formLabel = (form: (typeof LEGAL_FORMS)[number]) =>
  form === "EI" ? m.legal_form_ei() : form;

export const VAT_CHOICES = [
  { value: "EXEMPT", label: m.legal_vat_no },
  { value: "CHARGED", label: m.legal_vat_yes },
];

export const CASH_REGISTER_RULE =
  "https://bofip.impots.gouv.fr/bofip/10691-PGP.html";

export const CAPITAL = /^[1-9]\d{0,8}$/u;

export const POSTAL_CODE = /^\d{5}$/u;

export const VAT_NUMBER = /^FR\d{11}$/u;

export const LEGAL_TEXTS = [
  { kind: "TERMS", path: "terms" },
  { kind: "PRIVACY", path: "privacy" },
] as const satisfies {
  kind: (typeof LEGAL_TEXT_KINDS)[number];
  path: string;
}[];

export const titleOf = (kind: (typeof LEGAL_TEXTS)[number]["kind"]) =>
  kind === "TERMS" ? m.legal_terms() : m.legal_privacy();
