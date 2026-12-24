import type { Language } from "@rechop/emails/src/_components/brand";
import type { PdfBlock } from "@rechop/server/lib/pdf";

import type { publicSeller } from "../seller/model";

interface Form {
  fields: string[];
  intro: string;
  notice: string;
  strike: string;
  title: string;
  to: (seller: string) => string;
}

const FORMS: Record<Language, Form> = {
  fr: {
    title: "Formulaire de rétractation",
    intro:
      "(Veuillez compléter et renvoyer le présent formulaire uniquement si vous souhaitez vous rétracter du contrat.)",
    to: (seller) => `À l’attention de ${seller} :`,
    notice:
      "Je/nous (*) vous notifie/notifions (*) par la présente ma/notre (*) rétractation du contrat portant sur la vente du bien (*)/pour la prestation de services (*) ci-dessous :",
    fields: [
      "Commandé le (*)/reçu le (*) :",
      "Nom du (des) consommateur(s) :",
      "Adresse du (des) consommateur(s) :",
      "Signature du (des) consommateur(s) (uniquement en cas de notification du présent formulaire sur papier) :",
      "Date :",
    ],
    strike: "(*) Rayez la mention inutile.",
  },
  en: {
    title: "Model withdrawal form",
    intro:
      "(complete and return this form only if you wish to withdraw from the contract)",
    to: (seller) => `To ${seller}:`,
    notice:
      "I/We (*) hereby give notice that I/We (*) withdraw from my/our (*) contract of sale of the following goods (*)/for the provision of the following service (*),",
    fields: [
      "Ordered on (*)/received on (*),",
      "Name of consumer(s),",
      "Address of consumer(s),",
      "Signature of consumer(s) (only if this form is notified on paper),",
      "Date",
    ],
    strike: "(*) Delete as appropriate.",
  },
};

const contactOf = ({ address, email, legalName }: publicSeller) =>
  [
    legalName,
    address.line1,
    address.line2,
    `${address.postalCode} ${address.city}`,
    "France",
    email,
  ]
    .filter(Boolean)
    .join(", ");

export function withdrawalForm(language: Language, seller: publicSeller) {
  const { fields, intro, notice, strike, title, to } = FORMS[language];
  const blocks: PdfBlock[] = [
    { kind: "paragraph", text: intro },
    { kind: "paragraph", text: to(contactOf(seller)) },
    { kind: "field", text: notice },
    ...fields.map((text) => ({ kind: "field" as const, text })),
    { kind: "paragraph", text: strike },
  ];
  return { title, blocks };
}
