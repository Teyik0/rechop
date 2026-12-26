import { Text } from "react-email";

import type { PostalAddress } from "./_components/address";
import { Address } from "./_components/address";
import type { Brand } from "./_components/brand";
import { brandedSubject } from "./_components/brand";
import type { Hours } from "./_components/hours";
import { OpeningHours } from "./_components/hours";
import { Layout, paragraph, title } from "./_components/layout";
import type { PickupTime } from "./_components/pickup-time";
import { pickupTime } from "./_components/pickup-time";

interface OrderReadyProps {
  brand: Brand;
  hours: Hours | null;
  instructions: string | null;
  items: {
    orderItemId: string;
    productName: string;
    quantity: number | null;
    variantName: string | null;
  }[];
  order: number;
  pickup: PickupTime | null;
  place: PostalAddress;
}

const TEXTS = {
  fr: {
    subject: (order: number) => `Votre commande #${order} est prête`,
    ready: (order: number) =>
      `Bonne nouvelle ! Votre commande #${order} vous attend. Donnez ce numéro sur place : elle est déjà payée.`,
    chosen: (time: string) => `Vous avez choisi de venir ${time}.`,
    place: "Où la retirer",
    hours: "Horaires",
    contents: "Votre commande",
  },
  en: {
    subject: (order: number) => `Your order #${order} is ready`,
    ready: (order: number) =>
      `Good news! Your order #${order} is waiting for you. Give this number when you arrive: it is already paid.`,
    chosen: (time: string) => `You chose to come on ${time}.`,
    place: "Where to collect it",
    hours: "Opening hours",
    contents: "Your order",
  },
};

export const readySubject = ({
  brand,
  order,
}: Pick<OrderReadyProps, "brand" | "order">) =>
  brandedSubject(brand, TEXTS[brand.language].subject(order));

function OrderReady({
  brand,
  hours,
  instructions,
  items,
  order,
  pickup,
  place,
}: OrderReadyProps) {
  const { language } = brand;
  const texts = TEXTS[language];
  return (
    <Layout brand={brand} preview={readySubject({ brand, order })}>
      <Text className={paragraph}>{texts.ready(order)}</Text>
      {pickup ? (
        <Text className={paragraph}>
          {texts.chosen(pickupTime(pickup, language))}
        </Text>
      ) : null}
      <Text className={title}>{texts.place}</Text>
      <Address address={place} language={language} />
      {instructions ? (
        <Text className={`${paragraph} whitespace-pre-line`}>
          {instructions}
        </Text>
      ) : null}
      {hours ? (
        <>
          <Text className={title}>{texts.hours}</Text>
          <OpeningHours hours={hours} language={language} />
        </>
      ) : null}
      <Text className={title}>{texts.contents}</Text>
      {items.map((item) => (
        <Text className={`my-1 ${paragraph}`} key={item.orderItemId}>
          {item.quantity === null ? "" : `${item.quantity} × `}
          {item.productName}
          {item.variantName ? ` · ${item.variantName}` : ""}
        </Text>
      ))}
    </Layout>
  );
}

OrderReady.PreviewProps = {
  brand: {
    contactEmail: "bonjour@spice-world.example",
    language: "fr",
    name: "Spice World",
  },
  hours: {
    exceptions: [
      { endsOn: "2027-01-02", label: null, ranges: [], startsOn: "2026-12-31" },
    ],
    week: [
      { from: "mon", ranges: [], to: "mon" },
      {
        from: "tue",
        ranges: [
          { closes: "13:00", opens: "10:00" },
          { closes: "19:00", opens: "14:30" },
        ],
        to: "sat",
      },
      { from: "sun", ranges: [], to: "sun" },
    ],
  },
  instructions: "Sonnez à la porte bleue, au fond de la cour.",
  items: [
    {
      orderItemId: "1",
      productName: "Poivre de Kampot",
      quantity: 2,
      variantName: "100 g",
    },
  ],
  order: 1001,
  pickup: { at: new Date("2027-01-05T17:30:00Z"), timeZone: "Europe/Paris" },
  place: {
    city: "Lyon",
    country: "FR",
    line1: "8 rue Mercière",
    name: "Spice World Lyon",
    postalCode: "69002",
  },
} satisfies Parameters<typeof OrderReady>[0];

export default OrderReady;
