import { Text } from "react-email";

import type { Brand } from "./_components/brand";
import { brandedSubject } from "./_components/brand";
import { Layout, paragraph, title } from "./_components/layout";

interface WithdrawalReceivedProps {
  brand: Brand;
  email: string;
  order: number;
  receivedAt: Date;
  someItems: boolean;
  typed: { items: string | null; name: string } | null;
}

const LINKED = /[:/@：／＠](?=\S)|[.．。｡](?=\p{L})/gu;
const unlinked = (text: string) => text.replace(LINKED, "$& ");

const submitted = (receivedAt: Date, language: Brand["language"]) =>
  receivedAt.toLocaleString(language === "fr" ? "fr-FR" : "en-GB", {
    dateStyle: "long",
    timeStyle: "medium",
    timeZone: "Europe/Paris",
  });

const TEXTS = {
  fr: {
    subject: (order: number) => `Votre rétractation, commande #${order}`,
    received: (moment: string) =>
      `Nous avons reçu votre déclaration de rétractation le ${moment} (heure de Paris).`,
    content: "Votre déclaration",
    order: "Commande :",
    email: "Adresse email :",
    name: "Nom :",
    items: "Objet de la rétractation :",
    whole: "toute la commande",
    some: "certains articles, précisés dans le formulaire",
    keep: "Gardez cet email : il prouve que vous avez envoyé votre rétractation, et quand.",
    sendBack:
      "Le vendeur vérifie si vous pouvez vous rétracter de cet achat. Si oui, et si vous avez déjà reçu les articles, renvoyez-les au plus tard 14 jours après cette déclaration, sauf s'il propose de venir les chercher. Demandez-lui l'adresse de retour, et que faire si le colis est encore en route.",
    unmatched:
      "Aucune commande payée ne correspond à ce numéro et à cette adresse email. Votre déclaration est enregistrée et transmise au vendeur, avec le nom et les précisions saisis dans le formulaire. Vérifiez le numéro dans votre email de confirmation : s'il est faux, envoyez une nouvelle déclaration.",
    notYou:
      "Si cette déclaration ne vient pas de vous, dites-le vite au vendeur.",
    ignore:
      "Si vous n'avez rien commandé dans cette boutique, ignorez cet email.",
  },
  en: {
    subject: (order: number) => `Your withdrawal, order #${order}`,
    received: (moment: string) =>
      `We received your withdrawal on ${moment} (Paris time).`,
    content: "Your withdrawal",
    order: "Order:",
    email: "Email address:",
    name: "Name:",
    items: "What you withdraw from:",
    whole: "the whole order",
    some: "some items, named in the form",
    keep: "Keep this email: it proves that you sent your withdrawal, and when.",
    sendBack:
      "The seller checks whether you can withdraw from this purchase. If so, and if you already received the items, send them back within 14 days of this withdrawal, unless the seller offers to collect them. Ask them for the return address, and what to do if the parcel is still on its way.",
    unmatched:
      "No paid order matches this number and this email address. Your withdrawal is recorded and passed on to the seller, with the name and the details typed in the form. Check the number in your confirmation email: if it is wrong, send a new withdrawal.",
    notYou: "If you did not send this withdrawal, tell the seller quickly.",
    ignore: "If you ordered nothing in this store, ignore this email.",
  },
};

export const withdrawnSubject = ({
  brand,
  order,
}: Pick<WithdrawalReceivedProps, "brand" | "order">) =>
  brandedSubject(brand, TEXTS[brand.language].subject(order));

function WithdrawalReceived({
  brand,
  email,
  order,
  receivedAt,
  someItems,
  typed,
}: WithdrawalReceivedProps) {
  const texts = TEXTS[brand.language];
  const lines = [
    [texts.order, `#${order}`],
    [texts.email, email],
    ...(typed
      ? [
          [texts.name, unlinked(typed.name)],
          [texts.items, typed.items ? unlinked(typed.items) : texts.whole],
        ]
      : [[texts.items, someItems ? texts.some : texts.whole]]),
  ];
  return (
    <Layout brand={brand} preview={withdrawnSubject({ brand, order })}>
      <Text className={paragraph}>
        {texts.received(submitted(receivedAt, brand.language))}
      </Text>
      <Text className={title}>{texts.content}</Text>
      {lines.map(([label, value]) => (
        <Text className={`my-1 whitespace-pre-line ${paragraph}`} key={label}>
          {label} <strong className="text-[#0d0906]">{value}</strong>
        </Text>
      ))}
      <Text className={paragraph}>{texts.keep}</Text>
      <Text className={paragraph}>
        {typed ? texts.sendBack : texts.unmatched}
      </Text>
      <Text className={paragraph}>{typed ? texts.notYou : texts.ignore}</Text>
    </Layout>
  );
}

WithdrawalReceived.PreviewProps = {
  brand: {
    contactEmail: "bonjour@spice-world.example",
    language: "fr",
    name: "Spice World",
  },
  email: "camille@example.com",
  order: 1001,
  receivedAt: new Date("2026-12-24T09:30:12Z"),
  someItems: true,
  typed: { items: "2 × Poivre de Kampot, 100 g", name: "Camille Durand" },
} satisfies Parameters<typeof WithdrawalReceived>[0];

export default WithdrawalReceived;
