import { Column, Hr, Link, Row, Text } from "react-email";

import type { PostalAddress } from "./_components/address";
import { Address } from "./_components/address";
import type { Brand } from "./_components/brand";
import { brandedSubject } from "./_components/brand";
import { divider, Layout, paragraph, title } from "./_components/layout";
import type { PickupTime } from "./_components/pickup-time";
import { pickupTime } from "./_components/pickup-time";
import type { Relay } from "./_components/relay";
import { RelayPoint } from "./_components/relay";

interface OrderConfirmedProps {
  amounts: {
    discount: number;
    shipping: number;
    subtotal: number;
    total: number;
  };
  brand: Brand;
  currency: string;
  exported: boolean;
  items: {
    id: string;
    perishable: boolean;
    productName: string;
    quantity: number;
    totalPrice: number;
    variantName: string | null;
  }[];
  maxDays: number | null;
  order: number;
  pickup: (PickupTime & { place: PostalAddress }) | null;
  relay: Relay | null;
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
    vatNumber: string | null;
  } | null;
  shippingAddress: PostalAddress | null;
  taxes: { taxAmount: number; taxRate: number }[];
  withdrawal: { href: string; signedIn: boolean } | null;
  withTerms: boolean;
}

const TEXTS = {
  fr: {
    subject: (order: number) => `Commande #${order} confirmée`,
    thanks: (order: number) =>
      `Merci pour votre commande ! Nous avons bien reçu votre paiement pour la commande #${order} et nous la préparons. Vous recevrez un e-mail à l'expédition de chaque colis.`,
    thanksPickup: (order: number) =>
      `Merci pour votre commande ! Nous avons bien reçu votre paiement pour la commande #${order}. Nous vous écrirons dès qu’elle sera prête : attendez cet e-mail avant de venir la chercher.`,
    pickupAt: "À retirer",
    pickup: "Lieu de retrait",
    pickupPrice: "Retrait",
    pickupFree: "Gratuit",
    items: "Votre commande",
    subtotal: "Sous-total",
    discount: "Remise",
    shipping: "Livraison",
    free: "Offerte",
    tax: (rate: string) => `Dont TVA ${rate}`,
    exported:
      "Livraison hors du territoire de TVA de l’Union européenne : la TVA française n’est pas facturée. Des taxes peuvent être dues à l’arrivée.",
    total: "Total",
    address: "Adresse de livraison",
    delay: (days: number) =>
      `Livraison sous ${days} ${days === 1 ? "jour" : "jours"} au plus à compter de votre commande.`,
    seller: "Vendeur",
    vatExempt: "TVA non applicable, article 293 B du CGI",
    vatNumber: (number: string) => `N° de TVA ${number}`,
    mediator: "Médiateur de la consommation :",
    terms:
      "Vous trouverez en pièces jointes les conditions générales de vente que vous avez acceptées et le formulaire de rétractation.",
    form: "Vous trouverez en pièce jointe le formulaire de rétractation.",
    termsOnly:
      "Vous trouverez en pièce jointe les conditions générales de vente que vous avez acceptées.",
    noReturn:
      "Votre commande ne contient que des produits périssables : elle ne donne pas droit à la rétractation (article L. 221-28, 4° du code de la consommation).",
    noReturnOf: (names: string) =>
      `Pas de droit de rétractation pour les produits périssables : ${names} (article L. 221-28, 4° du code de la consommation).`,
    online:
      "Vous pouvez aussi vous rétracter en ligne, par le lien affiché sur le site où vous avez commandé.",
    withdraw: "Vous changez d’avis ?",
    withdrawLink: "Renoncer au contrat ici",
    withdrawHow:
      "Sans vous connecter, vous renoncez à toute la commande. Connecté à votre compte, vous pouvez choisir les articles.",
  },
  en: {
    subject: (order: number) => `Order #${order} confirmed`,
    thanks: (order: number) =>
      `Thank you for your order! We have received your payment for order #${order} and are preparing it. You will get an email as each parcel ships.`,
    thanksPickup: (order: number) =>
      `Thank you for your order! We have received your payment for order #${order}. We will write to you as soon as it is ready: wait for that email before you come to collect it.`,
    pickupAt: "To collect",
    pickup: "Pickup location",
    pickupPrice: "Pickup",
    pickupFree: "Free",
    items: "Your order",
    subtotal: "Subtotal",
    discount: "Discount",
    shipping: "Shipping",
    free: "Free",
    tax: (rate: string) => `Including ${rate} VAT`,
    exported:
      "Delivered outside the VAT area of the European Union: no French VAT is charged. Taxes may be due on arrival.",
    total: "Total",
    address: "Shipping address",
    delay: (days: number) =>
      `Delivered within ${days} ${days === 1 ? "day" : "days"} of your order at most.`,
    seller: "Seller",
    vatExempt: "VAT not applicable, article 293 B of the French tax code",
    vatNumber: (number: string) => `VAT number ${number}`,
    mediator: "Consumer mediator:",
    terms:
      "The terms of sale you accepted and the withdrawal form are attached to this email.",
    form: "The withdrawal form is attached to this email.",
    termsOnly: "The terms of sale you accepted are attached to this email.",
    noReturn:
      "Your order holds only goods that spoil quickly: there is no right to withdraw from it (article L. 221-28, 4° of the French consumer code).",
    noReturnOf: (names: string) =>
      `There is no right to withdraw from goods that spoil quickly: ${names} (article L. 221-28, 4° of the French consumer code).`,
    online:
      "You can also withdraw online, with the link shown on the site where you ordered.",
    withdraw: "Changed your mind?",
    withdrawLink: "Withdraw from contract here",
    withdrawHow:
      "Signed out, you give up the whole order. Signed in to your account, you can choose the items.",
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

function Withdraw({
  language,
  withdrawal,
}: Pick<OrderConfirmedProps, "withdrawal"> & {
  language: OrderConfirmedProps["brand"]["language"];
}) {
  const texts = TEXTS[language];
  if (!withdrawal) {
    return <Text className={paragraph}>{texts.online}</Text>;
  }
  return (
    <Text className={paragraph}>
      {texts.withdraw}{" "}
      <Link className="text-[#525f7f] underline" href={withdrawal.href}>
        {texts.withdrawLink}
      </Link>
      .{withdrawal.signedIn ? ` ${texts.withdrawHow}` : null}
    </Text>
  );
}

function Rights({
  items,
  language,
  withdrawal,
  withTerms,
}: Pick<OrderConfirmedProps, "items" | "withdrawal" | "withTerms"> & {
  language: OrderConfirmedProps["brand"]["language"];
}) {
  const texts = TEXTS[language];
  const spoiling = items.filter(({ perishable }) => perishable);
  if (spoiling.length === items.length) {
    return (
      <>
        {withTerms ? (
          <Text className={paragraph}>{texts.termsOnly}</Text>
        ) : null}
        <Text className={paragraph}>{texts.noReturn}</Text>
      </>
    );
  }
  const names = new Set(spoiling.map(({ productName }) => productName));
  return (
    <>
      <Text className={paragraph}>{withTerms ? texts.terms : texts.form}</Text>
      {names.size ? (
        <Text className={paragraph}>
          {texts.noReturnOf([...names].join(", "))}
        </Text>
      ) : null}
      <Withdraw language={language} withdrawal={withdrawal} />
    </>
  );
}

function OrderConfirmed({
  amounts,
  brand,
  currency,
  exported,
  items,
  maxDays,
  order,
  pickup,
  relay,
  seller,
  shippingAddress,
  taxes,
  withdrawal,
  withTerms,
}: OrderConfirmedProps) {
  const texts = TEXTS[brand.language];
  const money = new Intl.NumberFormat(brand.language, {
    currency,
    style: "currency",
  });
  const percent = new Intl.NumberFormat(brand.language, {
    maximumFractionDigits: 1,
    style: "percent",
  });
  const price = (cents: number) => money.format(cents / 100);
  const shippingPrice =
    amounts.shipping > 0 ? price(amounts.shipping) : texts.free;
  return (
    <Layout brand={brand} preview={confirmedSubject({ brand, order })}>
      <Text className={paragraph}>
        {pickup ? texts.thanksPickup(order) : texts.thanks(order)}
      </Text>
      {pickup ? (
        <>
          <Text className={title}>{texts.pickupAt}</Text>
          <Text className={`${paragraph} font-bold`}>
            {pickupTime(pickup, brand.language)}
          </Text>
        </>
      ) : null}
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
        value={pickup ? texts.pickupFree : shippingPrice}
      />
      <Row>
        <Column className={`w-3/4 ${title}`}>{texts.total}</Column>
        <Column className={`text-right ${title}`}>
          {price(amounts.total)}
        </Column>
      </Row>
      {taxes.map(({ taxAmount, taxRate }) => (
        <Line
          key={taxRate}
          label={texts.tax(percent.format(taxRate / 10_000))}
          value={price(taxAmount)}
        />
      ))}
      {exported ? <Text className={paragraph}>{texts.exported}</Text> : null}
      {pickup ? (
        <>
          <Hr className={divider} />
          <Text className={title}>{texts.pickup}</Text>
          <Address address={pickup.place} language={brand.language} />
        </>
      ) : null}
      {relay ? (
        <>
          <Hr className={divider} />
          <RelayPoint language={brand.language} relay={relay} />
        </>
      ) : null}
      {shippingAddress ? (
        <>
          <Hr className={divider} />
          <Text className={title}>{texts.address}</Text>
          <Address address={shippingAddress} language={brand.language} />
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
              vatNumber:
                seller.vatNumber === null
                  ? undefined
                  : texts.vatNumber(seller.vatNumber),
              mediator: `${texts.mediator} ${seller.mediator.name}, ${seller.mediator.url}`,
            }}
          />
          <Rights
            items={items}
            language={brand.language}
            withdrawal={withdrawal}
            withTerms={withTerms}
          />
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
    total: 2800,
  },
  currency: "EUR",
  exported: false,
  items: [
    {
      id: "1",
      perishable: false,
      productName: "Poivre de Kampot",
      quantity: 2,
      totalPrice: 1800,
      variantName: "100 g",
    },
    {
      id: "2",
      perishable: false,
      productName: "Cumin",
      quantity: 1,
      totalPrice: 800,
      variantName: null,
    },
  ],
  maxDays: 5,
  order: 1001,
  pickup: null,
  relay: null,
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
    vatNumber: null,
  },
  taxes: [],
  withdrawal: {
    href: "https://spice-world.example/fr/withdrawal?order=1001",
    signedIn: true,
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
