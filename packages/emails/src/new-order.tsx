import { Text } from "react-email";

import type { Brand } from "./_components/brand";
import { Button, Layout, paragraph, title } from "./_components/layout";
import type { PickupTime } from "./_components/pickup-time";
import { pickupTime } from "./_components/pickup-time";

interface Item {
  id: string;
  productName: string;
  quantity: number | null;
  variantName: string | null;
}

interface NewOrderProps {
  brand: Brand;
  buyer: string;
  items: (Item & { contents: Item[] })[];
  link: string;
  moved: boolean;
  order: number;
  partial: boolean;
  pickup: PickupTime | null;
  place: string;
}

const TEXTS = {
  fr: {
    subject: (order: number, time: string | undefined) =>
      time
        ? `Commande #${order} à préparer pour ${time}`
        : `Commande #${order} à préparer et à expédier`,
    paid: (place: string) => `Une commande payée est à préparer à ${place}.`,
    moved: (place: string) =>
      `Cette commande est maintenant à préparer à ${place}. Cette liste remplace celle d'un éventuel e-mail précédent.`,
    pickup: (time: string) => `Retrait ${time}`,
    shipped: "À expédier",
    buyer: "Client :",
    contents: "À préparer",
    part: "Une partie de",
    partial: "Le reste de la commande part dans un autre colis.",
    open: "Ouvrir la commande",
  },
  en: {
    subject: (order: number, time: string | undefined) =>
      time
        ? `Order #${order} to prepare for ${time}`
        : `Order #${order} to prepare and ship`,
    paid: (place: string) => `A paid order is to prepare at ${place}.`,
    moved: (place: string) =>
      `This order is now to prepare at ${place}. This list replaces the one of any earlier email.`,
    pickup: (time: string) => `Pickup ${time}`,
    shipped: "To ship",
    buyer: "Customer:",
    contents: "To prepare",
    part: "Part of",
    partial: "The rest of the order leaves in another parcel.",
    open: "Open the Order",
  },
};

export const newOrderSubject = ({
  brand: { language },
  order,
  pickup,
}: Pick<NewOrderProps, "brand" | "order" | "pickup">) =>
  TEXTS[language].subject(
    order,
    pickup ? pickupTime(pickup, language) : undefined,
  );

function NewOrder({
  brand,
  buyer,
  items,
  link,
  moved,
  order,
  partial,
  pickup,
  place,
}: NewOrderProps) {
  const { language } = brand;
  const texts = TEXTS[language];
  const lineOf = ({ productName, quantity, variantName }: Item) =>
    `${quantity === null ? texts.part : `${quantity} ×`} ${productName}${variantName ? ` · ${variantName}` : ""}`;
  return (
    <Layout brand={brand} preview={newOrderSubject({ brand, order, pickup })}>
      <Text className="m-0 text-xl font-bold text-[#0d0906]">
        #{order} ·{" "}
        {pickup ? texts.pickup(pickupTime(pickup, language)) : texts.shipped}
      </Text>
      <Text className={paragraph}>
        {moved ? texts.moved(place) : texts.paid(place)}
      </Text>
      <Text className={paragraph}>
        {texts.buyer} <strong className="text-[#0d0906]">{buyer}</strong>
      </Text>
      <Text className={title}>{texts.contents}</Text>
      {items.map((item) => (
        <Text className={`my-1 ${paragraph}`} key={item.id}>
          {lineOf(item)}
          {item.contents.map((content) => (
            <span key={content.id}>
              <br />
              {"– "}
              {lineOf(content)}
            </span>
          ))}
        </Text>
      ))}
      {partial ? <Text className={paragraph}>{texts.partial}</Text> : null}
      <Button href={link}>{texts.open}</Button>
    </Layout>
  );
}

NewOrder.PreviewProps = {
  brand: { language: "fr", name: "Spice World" },
  buyer: "Camille Robert",
  items: [
    {
      contents: [
        { id: "2", productName: "badji", quantity: 2, variantName: null },
        { id: "3", productName: "dal", quantity: 2, variantName: null },
      ],
      id: "1",
      productName: "menu végétarien",
      quantity: 2,
      variantName: null,
    },
    {
      contents: [],
      id: "4",
      productName: "curry",
      quantity: 1,
      variantName: "agneau",
    },
  ],
  link: "https://dashboard.rechop.app/orders/1",
  moved: false,
  order: 1042,
  partial: false,
  pickup: { at: new Date("2027-01-08T18:30:00Z"), timeZone: "Europe/Paris" },
  place: "Spice World Lyon",
} satisfies Parameters<typeof NewOrder>[0];

export default NewOrder;
