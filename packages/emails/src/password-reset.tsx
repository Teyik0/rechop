import { Hr, Text } from "react-email";

import type { Brand } from "./_components/brand";
import { brandedSubject } from "./_components/brand";
import { Button, divider, Layout, paragraph } from "./_components/layout";

const TEXTS = {
  en: {
    subject: "Your password was reset",
    done: "Your password was reset.",
    next: (name: string) =>
      `You can now sign in to your ${name} account with your new password.`,
    action: "Sign in",
    warning:
      "If you did not make this change, reset your password again right away.",
    advice: "To keep your account safe:",
    tips: [
      "Use a different password for each service",
      "Turn on two-factor authentication where you can",
      "Never share your password with anyone",
    ],
  },
  fr: {
    subject: "Votre mot de passe a été réinitialisé",
    done: "Votre mot de passe a été réinitialisé.",
    next: (name: string) =>
      `Vous pouvez maintenant vous connecter à votre compte ${name} avec votre nouveau mot de passe.`,
    action: "Se connecter",
    warning:
      "Si vous n'êtes pas à l'origine de ce changement, réinitialisez votre mot de passe tout de suite.",
    advice: "Pour votre sécurité, nous vous recommandons de :",
    tips: [
      "Utiliser un mot de passe unique pour chaque service",
      "Activer l'authentification à deux facteurs si disponible",
      "Ne jamais partager votre mot de passe avec qui que ce soit",
    ],
  },
};

export const passwordResetSubject = (brand: Brand) =>
  brandedSubject(brand, TEXTS[brand.language].subject);

function PasswordReset({
  brand,
  signInLink,
}: {
  brand: Brand;
  signInLink: string;
}) {
  const texts = TEXTS[brand.language];
  return (
    <Layout brand={brand} preview={passwordResetSubject(brand)}>
      <Text className={paragraph}>{texts.done}</Text>
      <Text className={paragraph}>{texts.next(brand.name)}</Text>
      <Button href={signInLink}>{texts.action}</Button>
      <Hr className={divider} />
      <Text className={paragraph}>{texts.warning}</Text>
      <Text className={paragraph}>{texts.advice}</Text>
      <Text className={`pl-4 ${paragraph}`}>
        {texts.tips.map((tip, index) => (
          <span key={tip}>
            {index > 0 && <br />}• {tip}
          </span>
        ))}
      </Text>
    </Layout>
  );
}

PasswordReset.PreviewProps = {
  brand: { language: "fr", name: "Spice World" },
  signInLink: "https://spice-world.rechop.app",
} satisfies Parameters<typeof PasswordReset>[0];

export default PasswordReset;
