import { Text } from "react-email";

import type { Brand } from "./_components/brand";
import { brandedSubject } from "./_components/brand";
import { Button, Layout, paragraph } from "./_components/layout";

const TEXTS = {
  en: {
    subject: "Your sign-in link",
    intro: (name: string) =>
      `Click the button below to sign in to ${name}. The link expires in 5 minutes and works only once.`,
    action: "Sign in",
    ignore: "If you did not ask for this, ignore this email.",
  },
  fr: {
    subject: "Votre lien de connexion",
    intro: (name: string) =>
      `Cliquez sur le bouton ci-dessous pour vous connecter à ${name}. Le lien expire dans 5 minutes et ne fonctionne qu'une fois.`,
    action: "Se connecter",
    ignore:
      "Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail.",
  },
};

export const magicLinkSubject = (brand: Brand) =>
  brandedSubject(brand, TEXTS[brand.language].subject);

function MagicLink({
  brand,
  signInLink,
}: {
  brand: Brand;
  signInLink: string;
}) {
  const texts = TEXTS[brand.language];
  return (
    <Layout brand={brand} preview={magicLinkSubject(brand)}>
      <Text className={paragraph}>{texts.intro(brand.name)}</Text>
      <Button href={signInLink}>{texts.action}</Button>
      <Text className={paragraph}>{texts.ignore}</Text>
    </Layout>
  );
}

MagicLink.PreviewProps = {
  brand: { language: "fr", name: "Spice World" },
  signInLink: "https://spice-world.rechop.app",
} satisfies Parameters<typeof MagicLink>[0];

export default MagicLink;
