import { Hr, Text } from "react-email";

import type { Brand } from "./_components/brand";
import { brandedSubject } from "./_components/brand";
import { Button, divider, Layout, paragraph } from "./_components/layout";

const TEXTS = {
  en: {
    subject: "Reset your password",
    asked: (name: string) =>
      `You asked to reset the password of your ${name} account.`,
    ask: "Click the button below to choose a new password:",
    action: "Reset my password",
    ignore: "If you did not ask for this, you can safely ignore this email.",
  },
  fr: {
    subject: "Réinitialisez votre mot de passe",
    asked: (name: string) =>
      `Vous avez demandé à réinitialiser le mot de passe de votre compte ${name}.`,
    ask: "Cliquez sur le bouton ci-dessous pour créer un nouveau mot de passe :",
    action: "Réinitialiser mon mot de passe",
    ignore:
      "Si vous n'avez pas demandé cette réinitialisation, vous pouvez ignorer cet e-mail en toute sécurité.",
  },
};

export const resetPasswordSubject = (brand: Brand) =>
  brandedSubject(brand, TEXTS[brand.language].subject);

function ResetPassword({
  brand,
  resetLink,
}: {
  brand: Brand;
  resetLink: string;
}) {
  const texts = TEXTS[brand.language];
  return (
    <Layout brand={brand} preview={resetPasswordSubject(brand)}>
      <Text className={paragraph}>{texts.asked(brand.name)}</Text>
      <Text className={paragraph}>{texts.ask}</Text>
      <Button href={resetLink}>{texts.action}</Button>
      <Hr className={divider} />
      <Text className={paragraph}>{texts.ignore}</Text>
    </Layout>
  );
}

ResetPassword.PreviewProps = {
  brand: { language: "fr", name: "Spice World" },
  resetLink: "https://spice-world.rechop.app",
} satisfies Parameters<typeof ResetPassword>[0];

export default ResetPassword;
