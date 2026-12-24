import type { Language } from "@rechop/emails/src/_components/brand";
import { renderPdf } from "@rechop/server/lib/pdf";

import { legalBlocks } from "../../legal-texts/format";
import type { publicText } from "../../legal-texts/model";
import { withdrawalForm } from "../../legal-texts/withdrawal-form";
import type { publicSeller } from "../../seller/model";
import type * as OrderModel from "../model";
import { SHOP_TIME_ZONE } from "../model";

export interface Contract {
  seller: publicSeller | undefined;
  terms: publicText | undefined;
}

const FILES = {
  fr: {
    terms: "conditions-generales-de-vente.pdf",
    form: "formulaire-de-retractation.pdf",
    title: "Conditions générales de vente",
    version: (version: number, date: string) =>
      `Version ${version} du ${date}, acceptée`,
    order: (number: number, shop: string) =>
      `pour la commande #${number}, ${shop}`,
  },
  en: {
    terms: "terms-of-sale.pdf",
    form: "withdrawal-form.pdf",
    title: "Terms of sale",
    version: (version: number, date: string) =>
      `Version ${version} of ${date}, accepted`,
    order: (number: number, shop: string) => `for order #${number}, ${shop}`,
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

export async function contractFiles(
  { createdAt, number }: OrderModel.orderResult,
  shop: string,
  language: Language,
  { seller, terms }: Contract,
) {
  const texts = FILES[language];
  const placed = texts.order(number, shop);
  const dated = { createdAt, language };
  const form =
    seller &&
    (await renderPdf({
      ...dated,
      ...withdrawalForm(language, contactOf(seller)),
      subtitle: placed,
    }));
  const accepted =
    terms &&
    (await renderPdf({
      ...dated,
      title: texts.title,
      subtitle: `${texts.version(
        terms.version,
        new Intl.DateTimeFormat(language, {
          dateStyle: "long",
          timeZone: SHOP_TIME_ZONE,
        }).format(terms.createdAt),
      )} ${placed}`,
      blocks: legalBlocks(terms.text),
    }));
  return [
    ...(accepted ? [{ filename: texts.terms, content: accepted }] : []),
    ...(form ? [{ filename: texts.form, content: form }] : []),
  ];
}
