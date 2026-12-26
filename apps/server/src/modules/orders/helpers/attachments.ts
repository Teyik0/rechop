import type { Language } from "@rechop/emails/src/_components/brand";
import { renderPdf } from "@rechop/server/lib/pdf";

import { legalBlocks } from "../../legal/format";
import type { publicSeller, publicText } from "../../legal/model";
import { withdrawalForm } from "../../legal/templates";
import type * as OrderModel from "../model";
import { SHOP_TIME_ZONE } from "../model";

export interface Contract {
  seller: publicSeller | undefined;
  terms: publicText | undefined;
  withdrawal: { href: string; signedIn: boolean } | null;
}

const FILES = {
  fr: {
    terms: "conditions-generales-de-vente.pdf",
    form: "formulaire-de-retractation.pdf",
    title: "Conditions générales de vente",
    version: (version: number, date: string) =>
      `Version ${version} du ${date}, acceptée`,
    order: (number: number) => `pour la commande #${number}`,
    online: "Renoncer au contrat en ligne :",
  },
  en: {
    terms: "terms-of-sale.pdf",
    form: "withdrawal-form.pdf",
    title: "Terms of sale",
    version: (version: number, date: string) =>
      `Version ${version} of ${date}, accepted`,
    order: (number: number) => `for order #${number}`,
    online: "Withdraw from the contract online:",
  },
};

export async function contractFiles(
  { createdAt, items, number }: OrderModel.orderResult,
  language: Language,
  { seller, terms, withdrawal }: Contract,
) {
  const texts = FILES[language];
  const placed = texts.order(number);
  const dated = {
    createdAt,
    language,
    link: withdrawal
      ? { label: texts.online, url: withdrawal.href }
      : undefined,
  };
  const form =
    seller &&
    items.some(({ perishable }) => !perishable) &&
    (await renderPdf({
      ...dated,
      ...withdrawalForm(language, seller),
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
