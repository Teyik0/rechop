import { Text } from "react-email";

import type { Brand } from "./_components/brand";
import { brandedSubject } from "./_components/brand";
import { Layout, paragraph, title } from "./_components/layout";
import type { Relay } from "./_components/relay";
import { RelayPoint } from "./_components/relay";

interface OrderShippedProps {
  brand: Brand;
  items: {
    orderItemId: string;
    productName: string;
    quantity: number | null;
    variantName: string | null;
  }[];
  order: number;
  parcel: number;
  parcels: number;
  relay: Relay | null;
  trackingNumber: string;
}

const TEXTS = {
  fr: {
    subject: (order: number) => `Votre commande #${order} a été expédiée`,
    parcelSubject: (order: number, parcel: number, parcels: number) =>
      `Votre commande #${order} : colis ${parcel} sur ${parcels} expédié`,
    shipped: "Bonne nouvelle ! Votre commande est en route.",
    parcelShipped: (parcel: number, parcels: number) =>
      `Bonne nouvelle ! Le colis ${parcel} sur ${parcels} de votre commande est en route. Chaque colis a son propre numéro de suivi.`,
    contents: "Dans ce colis",
    part: "Une partie de",
    tracking: "Numéro de suivi :",
  },
  en: {
    subject: (order: number) => `Your order #${order} has shipped`,
    parcelSubject: (order: number, parcel: number, parcels: number) =>
      `Your order #${order}: parcel ${parcel} of ${parcels} has shipped`,
    shipped: "Good news! Your order is on its way.",
    parcelShipped: (parcel: number, parcels: number) =>
      `Good news! Parcel ${parcel} of ${parcels} of your order is on its way. Each parcel has its own tracking number.`,
    contents: "In this parcel",
    part: "Part of",
    tracking: "Tracking number:",
  },
};

export const shippedSubject = ({
  brand,
  order,
  parcel,
  parcels,
}: Pick<OrderShippedProps, "brand" | "order" | "parcel" | "parcels">) => {
  const texts = TEXTS[brand.language];
  return brandedSubject(
    brand,
    parcels > 1
      ? texts.parcelSubject(order, parcel, parcels)
      : texts.subject(order),
  );
};

function OrderShipped({
  brand,
  items,
  order,
  parcel,
  parcels,
  relay,
  trackingNumber,
}: OrderShippedProps) {
  const texts = TEXTS[brand.language];
  return (
    <Layout
      brand={brand}
      preview={shippedSubject({ brand, order, parcel, parcels })}
    >
      <Text className={paragraph}>
        {parcels > 1 ? texts.parcelShipped(parcel, parcels) : texts.shipped}
      </Text>
      <Text className={title}>{texts.contents}</Text>
      {items.map((item) => (
        <Text className={`my-1 ${paragraph}`} key={item.orderItemId}>
          {item.quantity === null ? texts.part : `${item.quantity} ×`}{" "}
          {item.productName}
          {item.variantName ? ` · ${item.variantName}` : ""}
        </Text>
      ))}
      <Text className={paragraph}>
        {texts.tracking}{" "}
        <strong className="text-[#0d0906]">{trackingNumber}</strong>
      </Text>
      {relay ? <RelayPoint language={brand.language} relay={relay} /> : null}
    </Layout>
  );
}

OrderShipped.PreviewProps = {
  brand: {
    contactEmail: "bonjour@spice-world.example",
    language: "fr",
    name: "Spice World",
  },
  items: [
    {
      orderItemId: "1",
      productName: "Poivre de Kampot",
      quantity: 2,
      variantName: "100 g",
    },
  ],
  order: 1001,
  parcel: 1,
  parcels: 2,
  relay: {
    network: "Mondial Relay",
    place: {
      city: "Lyon",
      country: "FR",
      line1: "8 rue Gaspard",
      name: "Épicerie des Célestins",
      postalCode: "69002",
    },
  },
  trackingNumber: "6A12345678901",
} satisfies Parameters<typeof OrderShipped>[0];

export default OrderShipped;
