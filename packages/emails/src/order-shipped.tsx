import {
  Body,
  Container,
  Head,
  Hr,
  Html,
  Preview,
  Section,
  Tailwind,
  Text,
} from "react-email";

interface OrderShippedProps {
  items: {
    orderItemId: string;
    productName: string;
    quantity: number | null;
    variantName: string | null;
  }[];
  locale: string;
  order: number;
  parcel: number;
  parcels: number;
  storeName: string;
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
    signature: (storeName: string) => `— L'équipe ${storeName}`,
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
    signature: (storeName: string) => `— The ${storeName} team`,
  },
};

const languageOf = (locale: string) => (locale === "fr" ? "fr" : "en");

export const shippedSubject = ({
  locale,
  order,
  parcel,
  parcels,
}: Pick<OrderShippedProps, "locale" | "order" | "parcel" | "parcels">) => {
  const texts = TEXTS[languageOf(locale)];
  return parcels > 1
    ? texts.parcelSubject(order, parcel, parcels)
    : texts.subject(order);
};

function OrderShipped({
  items,
  locale,
  order,
  parcel,
  parcels,
  storeName,
  trackingNumber,
}: OrderShippedProps) {
  const language = languageOf(locale);
  const texts = TEXTS[language];
  return (
    <Html lang={language}>
      <Head />
      <Preview>{shippedSubject({ locale, order, parcel, parcels })}</Preview>
      <Tailwind>
        <Body className="bg-[#f6f9fc] font-sans" lang={language}>
          <Container className="mx-auto mb-16 bg-white py-5">
            <Section className="px-12">
              <Text className="m-0 text-2xl font-bold tracking-tight text-[#0d0906]">
                {storeName}
              </Text>
              <Hr className="my-5 border-t-[#e6ebf1]" />
              <Text className="text-left text-base leading-6 text-[#525f7f]">
                {parcels > 1
                  ? texts.parcelShipped(parcel, parcels)
                  : texts.shipped}
              </Text>
              <Text className="mb-0 text-left text-base leading-6 font-bold text-[#0d0906]">
                {texts.contents}
              </Text>
              {items.map((item) => (
                <Text
                  className="my-1 text-left text-base leading-6 text-[#525f7f]"
                  key={item.orderItemId}
                >
                  {item.quantity === null ? texts.part : `${item.quantity} ×`}{" "}
                  {item.productName}
                  {item.variantName ? ` · ${item.variantName}` : ""}
                </Text>
              ))}
              <Text className="text-left text-base leading-6 text-[#525f7f]">
                {texts.tracking}{" "}
                <strong className="text-[#0d0906]">{trackingNumber}</strong>
              </Text>
              <Text className="text-left text-base leading-6 text-[#525f7f]">
                {texts.signature(storeName)}
              </Text>
            </Section>
          </Container>
        </Body>
      </Tailwind>
    </Html>
  );
}

export default OrderShipped;
