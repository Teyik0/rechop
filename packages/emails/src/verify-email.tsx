import { Hr, Text } from "react-email";

import type { Brand } from "./_components/brand";
import { brandedSubject } from "./_components/brand";
import { Button, divider, Layout, paragraph } from "./_components/layout";

const TEXTS = {
  en: {
    subject: "Confirm your email address",
    welcome: (name: string) => `Thank you for creating your ${name} account.`,
    ask: "Please confirm your email address with the button below:",
    action: "Confirm my email",
  },
  fr: {
    subject: "Confirmez votre adresse e-mail",
    welcome: (name: string) => `Merci d'avoir créé votre compte ${name}.`,
    ask: "Veuillez confirmer votre adresse e-mail en cliquant sur le bouton ci-dessous :",
    action: "Confirmer mon e-mail",
  },
};

export const verifyEmailSubject = (brand: Brand) =>
  brandedSubject(brand, TEXTS[brand.language].subject);

function VerifyEmail({
  brand,
  verifyLink,
}: {
  brand: Brand;
  verifyLink: string;
}) {
  const texts = TEXTS[brand.language];
  return (
    <Layout brand={brand} preview={verifyEmailSubject(brand)}>
      <Text className={paragraph}>{texts.welcome(brand.name)}</Text>
      <Text className={paragraph}>{texts.ask}</Text>
      <Button href={verifyLink}>{texts.action}</Button>
      <Hr className={divider} />
    </Layout>
  );
}

VerifyEmail.PreviewProps = {
  brand: { language: "fr", name: "Spice World" },
  verifyLink: "https://spice-world.rechop.app",
} satisfies Parameters<typeof VerifyEmail>[0];

export default VerifyEmail;
