import { Text } from "react-email";

import type { Brand } from "./_components/brand";
import { brandedSubject } from "./_components/brand";
import { Layout, paragraph, title } from "./_components/layout";

interface Line {
  productName: string;
  quantity: number;
  variantName: string | null;
}

interface WithdrawalReceivedProps {
  brand: Brand;
  email: string;
  items: {
    line: Line & { children: Line[]; giftOf: string | null };
    orderItemId: string;
    quantity: number;
  }[];
  name: string;
  order: number;
  receivedAt: Date;
}

const LINKED = /[:/@：／＠](?=\S)|[.．。｡](?=\p{L})/gu;
const unlinked = (text: string) => text.replace(LINKED, "$& ");

const nameOf = ({ productName, variantName }: Line) =>
  variantName ? `${productName} · ${variantName}` : productName;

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
    gift: "offert",
    keep: "Gardez cet email : il prouve que vous avez envoyé votre rétractation, et quand.",
    sendBack:
      "Le vendeur vérifie si vous pouvez vous rétracter de cet achat. Si oui, et si vous avez déjà reçu les articles, renvoyez-les au plus tard 14 jours après cette déclaration, sauf s'il propose de venir les chercher. Demandez-lui l'adresse de retour, et que faire si le colis est encore en route.",
    notYou:
      "Si cette déclaration ne vient pas de vous, dites-le vite au vendeur.",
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
    gift: "gift",
    keep: "Keep this email: it proves that you sent your withdrawal, and when.",
    sendBack:
      "The seller checks whether you can withdraw from this purchase. If so, and if you already received the items, send them back within 14 days of this withdrawal, unless the seller offers to collect them. Ask them for the return address, and what to do if the parcel is still on its way.",
    notYou: "If you did not send this withdrawal, tell the seller quickly.",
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
  items,
  name,
  order,
  receivedAt,
}: WithdrawalReceivedProps) {
  const texts = TEXTS[brand.language];
  const lines = [
    [texts.order, `#${order}`],
    [texts.email, email],
    [texts.name, unlinked(name)],
    [
      texts.items,
      items
        .map(({ line, quantity }) => {
          const contents = line.children.map(
            (child) => `${child.quantity / line.quantity} × ${nameOf(child)}`,
          );
          return `${quantity} × ${nameOf(line)}${contents.length ? ` (${contents.join(", ")})` : ""}${line.giftOf ? ` · ${texts.gift}` : ""}`;
        })
        .join("\n") || texts.whole,
    ],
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
      <Text className={paragraph}>{texts.sendBack}</Text>
      <Text className={paragraph}>{texts.notYou}</Text>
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
  items: [
    {
      line: {
        children: [
          {
            productName: "Poivre de Kampot",
            quantity: 2,
            variantName: "100 g",
          },
          { productName: "Fleur de sel", quantity: 4, variantName: null },
        ],
        giftOf: null,
        productName: "Coffret Découverte",
        quantity: 2,
        variantName: null,
      },
      orderItemId: "1",
      quantity: 1,
    },
  ],
  name: "Camille Durand",
  order: 1001,
  receivedAt: new Date("2026-12-24T09:30:12Z"),
} satisfies Parameters<typeof WithdrawalReceived>[0];

export default WithdrawalReceived;
