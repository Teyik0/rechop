import { Text } from "react-email";

import type { Brand, Language } from "./_components/brand";
import { brandedSubject } from "./_components/brand";
import { Layout, paragraph } from "./_components/layout";

type Purpose =
  "sign-in" | "email-verification" | "forget-password" | "change-email";

const TEXTS = {
  en: {
    subject: (code: string) => `Your code: ${code}`,
    purposes: {
      "sign-in": "sign in",
      "email-verification": "verify your email address",
      "forget-password": "reset your password",
      "change-email": "confirm your new email address",
    },
    intro: (purpose: string) => `Here is your code to ${purpose}:`,
    expiry:
      "It expires in 5 minutes. If you did not ask for this, ignore this email.",
  },
  fr: {
    subject: (code: string) => `Votre code : ${code}`,
    purposes: {
      "sign-in": "vous connecter",
      "email-verification": "vérifier votre adresse e-mail",
      "forget-password": "réinitialiser votre mot de passe",
      "change-email": "confirmer votre nouvelle adresse e-mail",
    },
    intro: (purpose: string) => `Voici votre code pour ${purpose} :`,
    expiry:
      "Il expire dans 5 minutes. Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail.",
  },
} satisfies Record<
  Language,
  { purposes: Record<Purpose, string> } & Record<string, unknown>
>;

export const oneTimeCodeSubject = (brand: Brand, code: string) =>
  brandedSubject(brand, TEXTS[brand.language].subject(code));

function OneTimeCode({
  brand,
  code,
  purpose,
}: {
  brand: Brand;
  code: string;
  purpose: Purpose;
}) {
  const texts = TEXTS[brand.language];
  return (
    <Layout brand={brand} preview={oneTimeCodeSubject(brand, code)}>
      <Text className={paragraph}>{texts.intro(texts.purposes[purpose])}</Text>
      <Text className="my-6 text-center font-mono text-3xl font-bold tracking-[0.4em] text-[#1a1f36]">
        {code}
      </Text>
      <Text className={paragraph}>{texts.expiry}</Text>
    </Layout>
  );
}

OneTimeCode.PreviewProps = {
  brand: { language: "fr", name: "Spice World" },
  code: "482913",
  purpose: "sign-in",
} satisfies Parameters<typeof OneTimeCode>[0];

export default OneTimeCode;
