import { Hr, Text } from "react-email";

import type { Language } from "./_components/brand";
import { brandedSubject, PLATFORM } from "./_components/brand";
import { Button, divider, Layout, paragraph } from "./_components/layout";

interface TwoFactorResetProps {
  language: Language;
  signInLink: string;
}

const TEXTS = {
  en: {
    subject: "Your two-factor authentication was reset",
    reset:
      "The Rechop team reset the two-factor authentication of your account. You were signed out everywhere, and your connected assistants were disconnected.",
    next: "Sign in again, then set up two-factor authentication with your new device. Your API keys work again once it is on.",
    signIn: "Sign In",
    alert:
      "You did not ask for this? Someone may be trying to get into your account. Choose a new password right away, then set up two-factor authentication before they do.",
  },
  fr: {
    subject: "Votre double authentification a été réinitialisée",
    reset:
      "L'équipe Rechop a réinitialisé la double authentification de votre compte. Toutes vos sessions ont été fermées, et vos assistants connectés ont été déconnectés.",
    next: "Reconnectez-vous, puis configurez la double authentification avec votre nouvel appareil. Vos clés API fonctionneront à nouveau dès qu'elle sera activée.",
    signIn: "Se connecter",
    alert:
      "Vous ne l'avez pas demandé ? Quelqu'un essaie peut-être d'entrer dans votre compte. Choisissez tout de suite un nouveau mot de passe, puis configurez la double authentification avant cette personne.",
  },
};

export const twoFactorResetSubject = (language: Language) =>
  brandedSubject({ language, name: PLATFORM }, TEXTS[language].subject);

function TwoFactorReset({ language, signInLink }: TwoFactorResetProps) {
  const texts = TEXTS[language];
  return (
    <Layout
      brand={{ language, name: PLATFORM }}
      preview={twoFactorResetSubject(language)}
    >
      <Text className={paragraph}>{texts.reset}</Text>
      <Text className={paragraph}>{texts.next}</Text>
      <Button href={signInLink}>{texts.signIn}</Button>
      <Hr className={divider} />
      <Text className={paragraph}>{texts.alert}</Text>
    </Layout>
  );
}

TwoFactorReset.PreviewProps = {
  language: "fr",
  signInLink: "https://dashboard.rechop.app",
} satisfies TwoFactorResetProps;

export default TwoFactorReset;
