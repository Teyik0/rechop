import { Text } from "react-email";

import type { Language } from "./_components/brand";
import { brandedSubject, PLATFORM } from "./_components/brand";
import { Button, Layout, paragraph } from "./_components/layout";

interface WelcomeProps {
  dashboardLink: string;
  language: Language;
  storeName: string;
}

const TEXTS = {
  en: {
    subject: (store: string) => `${store} is created`,
    welcome: (store: string) =>
      `Welcome! Your store ${store} is created on Rechop.`,
    next: "Add your products, their prices and your shipping rates. The home page of your dashboard lists what is left to do before your first sale.",
    open: "Open My Dashboard",
  },
  fr: {
    subject: (store: string) => `${store} est créée`,
    welcome: (store: string) =>
      `Bienvenue ! Votre boutique ${store} est créée sur Rechop.`,
    next: "Ajoutez vos produits, leurs prix et vos tarifs de livraison. La page d'accueil de votre back-office liste ce qu'il reste à faire avant votre première vente.",
    open: "Ouvrir mon back-office",
  },
};

export const welcomeSubject = ({
  language,
  storeName,
}: Pick<WelcomeProps, "language" | "storeName">) =>
  brandedSubject(
    { language, name: PLATFORM },
    TEXTS[language].subject(storeName),
  );

function Welcome({ dashboardLink, language, storeName }: WelcomeProps) {
  const texts = TEXTS[language];
  return (
    <Layout
      brand={{ language, name: PLATFORM }}
      preview={welcomeSubject({ language, storeName })}
    >
      <Text className={paragraph}>{texts.welcome(storeName)}</Text>
      <Text className={paragraph}>{texts.next}</Text>
      <Button href={dashboardLink}>{texts.open}</Button>
    </Layout>
  );
}

Welcome.PreviewProps = {
  dashboardLink: "https://dashboard.rechop.app",
  language: "fr",
  storeName: "Maison Verdier",
} satisfies WelcomeProps;

export default Welcome;
