import { Column, Hr, Row, Text } from "react-email";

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
  maxDays: number | null;
  order: number;
  seller: {
    address: {
      city: string;
      line1: string;
      line2?: string;
      postalCode: string;
    };
    email: string;
    legalName: string;
    mediator: { name: string; url: string };
    phone: string;
    registry: string;
    siren: string;
    vatExempt: boolean;
  } | null;
  shippingAddress: {
    city: string;
    country: string;
    line1: string;
    line2?: string;
    name: string;
    postalCode: string;
    region?: string;
  } | null;
  withTerms: boolean;
}

const TEXTS = {
  fr: {
    subject: (order: number) => `Commande #${order} confirmée`,
    thanks: (order: number) =>
      `Merci pour votre commande ! Nous avons bien reçu votre paiement pour la commande #${order} et nous la préparons. Vous recevrez un e-mail à l'expédition de chaque colis.`,
    items: "Votre commande",
    subtotal: "Sous-total",
    discount: "Remise",
    shipping: "Livraison",
    free: "Offerte",
    tax: "Taxes",
    total: "Total",
    address: "Adresse de livraison",
    delay: (days: number) =>
      `Livraison sous ${days} ${days === 1 ? "jour" : "jours"} au plus à compter de votre commande.`,
    seller: "Vendeur",
    vatExempt: "TVA non applicable, article 293 B du CGI",
    mediator: "Médiateur de la consommation :",
    terms:
      "Vous trouverez en pièces jointes les conditions générales de vente que vous avez acceptées et le formulaire de rétractation.",
    form: "Vous trouverez en pièce jointe le formulaire de rétractation.",
    online:
      "Vous pouvez aussi vous rétracter en ligne, par le lien affiché sur le site où vous avez commandé.",
  },
  en: {
    subject: (order: number) => `Order #${order} confirmed`,
    thanks: (order: number) =>
      `Thank you for your order! We have received your payment for order #${order} and are preparing it. You will get an email as each parcel ships.`,
    items: "Your order",
    subtotal: "Subtotal",
    discount: "Discount",
    shipping: "Shipping",
    free: "Free",
    tax: "Taxes",
    total: "Total",
    address: "Shipping address",
    delay: (days: number) =>
      `Delivered within ${days} ${days === 1 ? "day" : "days"} of your order at most.`,
    seller: "Seller",
    vatExempt: "VAT not applicable, article 293 B of the French tax code",
    mediator: "Consumer mediator:",
    terms:
      "The terms of sale you accepted and the withdrawal form are attached to this email.",
    form: "The withdrawal form is attached to this email.",
    online:
      "You can also withdraw online, with the link shown on the site where you ordered.",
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

function Lines({ lines }: { lines: Record<string, string | undefined> }) {
  return (
    <Text className={`mt-1 ${paragraph}`}>
      {Object.entries(lines)
        .filter(([, line]) => line)
        .map(([field, line]) => (
          <span key={field}>
            {line}
            <br />
          </span>
        ))}
    </Text>
  );
}

function OrderConfirmed({
  amounts,
  brand,
  currency,
  items,
  maxDays,
  order,
  seller,
  shippingAddress,
  withTerms,
}: OrderConfirmedProps) {
  const texts = TEXTS[brand.language];
  const money = new Intl.NumberFormat(brand.language, {
    currency,
    style: "currency",
  });
  const price = (cents: number) => money.format(cents / 100);
  return (
    <Layout brand={brand} preview={confirmedSubject({ brand, order })}>
      <Text className={paragraph}>{texts.thanks(order)}</Text>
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
        label={texts.shipping}
        value={amounts.shipping > 0 ? price(amounts.shipping) : texts.free}
      />
      {amounts.tax > 0 && <Line label={texts.tax} value={price(amounts.tax)} />}
      <Row>
        <Column className={`w-3/4 ${title}`}>{texts.total}</Column>
        <Column className={`text-right ${title}`}>
          {price(amounts.total)}
        </Column>
      </Row>
      {shippingAddress ? (
        <>
          <Hr className={divider} />
          <Text className={title}>{texts.address}</Text>
          <Lines
            lines={{
              name: shippingAddress.name,
              line1: shippingAddress.line1,
              line2: shippingAddress.line2,
              city: `${shippingAddress.postalCode} ${shippingAddress.city}`,
              region: shippingAddress.region,
              country: new Intl.DisplayNames([brand.language], {
                type: "region",
              }).of(shippingAddress.country),
            }}
          />
        </>
      ) : null}
      {maxDays ? (
        <Text className={paragraph}>{texts.delay(maxDays)}</Text>
      ) : null}
      {seller ? (
        <>
          <Hr className={divider} />
          <Text className={title}>{texts.seller}</Text>
          <Lines
            lines={{
              name: seller.legalName,
              siren: `SIREN ${seller.siren.replace(/\d{3}(?=\d)/gu, "$& ")}, ${seller.registry}`,
              line1: seller.address.line1,
              line2: seller.address.line2,
              city: `${seller.address.postalCode} ${seller.address.city}, France`,
              contact: `${seller.email} · ${seller.phone}`,
              vat: seller.vatExempt ? texts.vatExempt : undefined,
              mediator: `${texts.mediator} ${seller.mediator.name}, ${seller.mediator.url}`,
            }}
          />
          <Text className={paragraph}>
            {withTerms ? texts.terms : texts.form} {texts.online}
          </Text>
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
  maxDays: 5,
  order: 1001,
  seller: {
    address: {
      city: "Paris",
      line1: "1 rue de l’Exemple",
      postalCode: "75000",
    },
    email: "contact@spice-world.example",
    legalName: "Spice World (boutique de démonstration)",
    mediator: {
      name: "Médiateur de démonstration",
      url: "https://example.com",
    },
    phone: "01 99 00 00 00",
    registry: "RCS (démonstration)",
    siren: "000000000",
    vatExempt: true,
  },
  withTerms: true,
  shippingAddress: {
    city: "Lyon",
    country: "FR",
    line1: "12 rue des Épices",
    name: "Camille Martin",
    postalCode: "69001",
  },
} satisfies Parameters<typeof OrderConfirmed>[0];

export default OrderConfirmed;
