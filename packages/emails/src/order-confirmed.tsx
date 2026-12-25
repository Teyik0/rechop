import { Column, Hr, Row, Text } from "react-email";

import type { PostalAddress } from "./_components/address";
import { Address } from "./_components/address";
import type { Brand } from "./_components/brand";
import { brandedSubject } from "./_components/brand";
import { divider, Layout, paragraph, title } from "./_components/layout";

interface OrderConfirmedProps {
  amounts: {
    discount: number;
    shipping: number;
    subtotal: number;
    tax: number;
    total: number;
  };
  brand: Brand;
  currency: string;
  items: {
    id: string;
    productName: string;
    quantity: number;
    totalPrice: number;
    variantName: string | null;
  }[];
  order: number;
  pickup: { place: PostalAddress; readyHours: number } | null;
  shippingAddress: PostalAddress | null;
}

const TEXTS = {
  fr: {
    subject: (order: number) => `Commande #${order} confirmée`,
    thanks: (order: number) =>
      `Merci pour votre commande ! Nous avons bien reçu votre paiement pour la commande #${order} et nous la préparons. Vous recevrez un e-mail à l'expédition de chaque colis.`,
    thanksPickup: (order: number, hours: number) =>
      `Merci pour votre commande ! Nous avons bien reçu votre paiement pour la commande #${order}. Elle sera prête sous ${hours} h : attendez notre e-mail avant de venir la chercher.`,
    pickup: "Lieu de retrait",
    pickupPrice: "Retrait",
    items: "Votre commande",
    subtotal: "Sous-total",
    discount: "Remise",
    shipping: "Livraison",
    free: "Offerte",
    tax: "Taxes",
    total: "Total",
    address: "Adresse de livraison",
  },
  en: {
    subject: (order: number) => `Order #${order} confirmed`,
    thanks: (order: number) =>
      `Thank you for your order! We have received your payment for order #${order} and are preparing it. You will get an email as each parcel ships.`,
    thanksPickup: (order: number, hours: number) =>
      `Thank you for your order! We have received your payment for order #${order}. It will be ready within ${hours} h: wait for our email before you come to collect it.`,
    pickup: "Pickup location",
    pickupPrice: "Pickup",
    items: "Your order",
    subtotal: "Subtotal",
    discount: "Discount",
    shipping: "Shipping",
    free: "Free",
    tax: "Taxes",
    total: "Total",
    address: "Shipping address",
  },
};

export const confirmedSubject = ({
  brand,
  order,
}: Pick<OrderConfirmedProps, "brand" | "order">) =>
  brandedSubject(brand, TEXTS[brand.language].subject(order));

function Line({ label, value }: { label: string; value: string }) {
  return (
    <Row>
      <Column className={`my-1 w-3/4 ${paragraph}`}>{label}</Column>
      <Column className={`my-1 text-right ${paragraph}`}>{value}</Column>
    </Row>
  );
}

function OrderConfirmed({
  amounts,
  brand,
  currency,
  items,
  order,
  pickup,
  shippingAddress,
}: OrderConfirmedProps) {
  const texts = TEXTS[brand.language];
  const money = new Intl.NumberFormat(brand.language, {
    currency,
    style: "currency",
  });
  const price = (cents: number) => money.format(cents / 100);
  return (
    <Layout brand={brand} preview={confirmedSubject({ brand, order })}>
      <Text className={paragraph}>
        {pickup
          ? texts.thanksPickup(order, pickup.readyHours)
          : texts.thanks(order)}
      </Text>
      <Text className={title}>{texts.items}</Text>
      {items.map((item) => (
        <Line
          key={item.id}
          label={`${item.quantity} × ${item.productName}${item.variantName ? ` · ${item.variantName}` : ""}`}
          value={price(item.totalPrice)}
        />
      ))}
      <Hr className={divider} />
      <Line label={texts.subtotal} value={price(amounts.subtotal)} />
      {amounts.discount > 0 && (
        <Line label={texts.discount} value={`−${price(amounts.discount)}`} />
      )}
      <Line
        label={pickup ? texts.pickupPrice : texts.shipping}
        value={amounts.shipping > 0 ? price(amounts.shipping) : texts.free}
      />
      {amounts.tax > 0 && <Line label={texts.tax} value={price(amounts.tax)} />}
      <Row>
        <Column className={`w-3/4 ${title}`}>{texts.total}</Column>
        <Column className={`text-right ${title}`}>
          {price(amounts.total)}
        </Column>
      </Row>
      {pickup ? (
        <>
          <Hr className={divider} />
          <Text className={title}>{texts.pickup}</Text>
          <Address address={pickup.place} language={brand.language} />
        </>
      ) : null}
      {shippingAddress ? (
        <>
          <Hr className={divider} />
          <Text className={title}>{texts.address}</Text>
          <Address address={shippingAddress} language={brand.language} />
        </>
      ) : null}
    </Layout>
  );
}

OrderConfirmed.PreviewProps = {
  brand: {
    contactEmail: "bonjour@spice-world.example",
    language: "fr",
    name: "Spice World",
  },
  amounts: {
    discount: 300,
    shipping: 500,
    subtotal: 2600,
    tax: 0,
    total: 2800,
  },
  currency: "EUR",
  items: [
    {
      id: "1",
      productName: "Poivre de Kampot",
      quantity: 2,
      totalPrice: 1800,
      variantName: "100 g",
    },
    {
      id: "2",
      productName: "Cumin",
      quantity: 1,
      totalPrice: 800,
      variantName: null,
    },
  ],
  order: 1001,
  pickup: null,
  shippingAddress: {
    city: "Lyon",
    country: "FR",
    line1: "12 rue des Épices",
    name: "Camille Martin",
    postalCode: "69001",
  },
} satisfies Parameters<typeof OrderConfirmed>[0];

export default OrderConfirmed;
