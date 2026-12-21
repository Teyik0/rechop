import { Hr, Text } from "react-email";

import type { Brand } from "./_components/brand";
import { brandedSubject } from "./_components/brand";
import { Button, divider, Layout, paragraph } from "./_components/layout";

const TEXTS = {
  en: {
    subject: "Approve your email address change",
    asked: (name: string) =>
      `You asked to replace the email address of your ${name} account with`,
    next: "If this was you, approve the change with the button below. We will then send a verification link to the new address.",
    action: "Approve the change",
    ignore:
      "If you did not ask for this change, ignore this email and change your password.",
  },
  fr: {
    subject: "Approuvez le changement de votre adresse e-mail",
    asked: (name: string) =>
      `Vous avez demandé à remplacer l'adresse e-mail de votre compte ${name} par`,
    next: "Si c'est bien vous, approuvez ce changement en cliquant sur le bouton ci-dessous. Nous enverrons ensuite un lien de vérification à la nouvelle adresse.",
    action: "Approuver le changement",
    ignore:
      "Si vous n'avez pas demandé ce changement, ignorez cet e-mail et changez votre mot de passe.",
  },
};

export const changeEmailSubject = (brand: Brand) =>
  brandedSubject(brand, TEXTS[brand.language].subject);

function ChangeEmailVerification({
  brand,
  newEmail,
  verifyLink,
}: {
  brand: Brand;
  newEmail: string;
  verifyLink: string;
}) {
  const texts = TEXTS[brand.language];
  return (
    <Layout brand={brand} preview={changeEmailSubject(brand)}>
      <Text className={paragraph}>
        {texts.asked(brand.name)} <strong>{newEmail}</strong>.
      </Text>
      <Text className={paragraph}>{texts.next}</Text>
      <Button href={verifyLink}>{texts.action}</Button>
      <Hr className={divider} />
      <Text className={paragraph}>{texts.ignore}</Text>
    </Layout>
  );
}

ChangeEmailVerification.PreviewProps = {
  brand: { language: "fr", name: "Spice World" },
  newEmail: "new@example.com",
  verifyLink: "https://spice-world.rechop.app",
} satisfies Parameters<typeof ChangeEmailVerification>[0];

export default ChangeEmailVerification;
