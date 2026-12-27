import { Text } from "react-email";

import type { Brand, Language } from "./_components/brand";
import { Layout, paragraph } from "./_components/layout";

export type CodePurpose = "signIn" | "password" | "deletion";

const TEXTS = {
  en: {
    actions: {
      signIn: (name: string) => `sign in to ${name}`,
      password: (name: string) => `choose your password at ${name}`,
      deletion: (name: string) => `delete your account at ${name}`,
    },
    subject: (code: string, action: string) =>
      `${code}: your code to ${action}`,
    intro: (action: string) => `Here is your code to ${action}:`,
    only: "It does nothing else, works once, and expires in 10 minutes.",
    secret:
      "Type it only on the page where you asked for it, and give it to no one: nobody from the store will ever ask you for it.",
    ignore:
      "If you did not ask for this, ignore this email: nothing changes without the code.",
  },
  fr: {
    actions: {
      signIn: (name: string) => `vous connecter à ${name}`,
      password: (name: string) => `choisir votre mot de passe chez ${name}`,
      deletion: (name: string) => `supprimer votre compte chez ${name}`,
    },
    subject: (code: string, action: string) =>
      `${code} : votre code pour ${action}`,
    intro: (action: string) => `Voici votre code pour ${action} :`,
    only: "Il ne sert à rien d'autre, ne fonctionne qu'une fois, et expire dans 10 minutes.",
    secret:
      "Tapez-le uniquement sur la page où vous l'avez demandé, et ne le donnez à personne : la boutique ne vous le demandera jamais.",
    ignore:
      "Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail : rien ne change sans le code.",
  },
} satisfies Record<
  Language,
  { actions: Record<CodePurpose, (name: string) => string> } & Record<
    string,
    unknown
  >
>;

const spaced = (code: string) =>
  `${code.slice(0, code.length / 2)} ${code.slice(code.length / 2)}`;

const actionOf = (brand: Brand, purpose: CodePurpose) =>
  TEXTS[brand.language].actions[purpose](brand.name);

export const customerCodeSubject = (
  brand: Brand,
  code: string,
  purpose: CodePurpose,
) => TEXTS[brand.language].subject(spaced(code), actionOf(brand, purpose));

function CustomerCode({
  brand,
  code,
  purpose,
}: {
  brand: Brand;
  code: string;
  purpose: CodePurpose;
}) {
  const texts = TEXTS[brand.language];
  return (
    <Layout brand={brand} preview={customerCodeSubject(brand, code, purpose)}>
      <Text className={paragraph}>{texts.intro(actionOf(brand, purpose))}</Text>
      <Text className="my-6 text-center font-mono text-3xl font-bold tracking-[0.4em] text-[#1a1f36]">
        {code}
      </Text>
      <Text className={paragraph}>{texts.only}</Text>
      <Text className={paragraph}>{texts.secret}</Text>
      <Text className={paragraph}>{texts.ignore}</Text>
    </Layout>
  );
}

CustomerCode.PreviewProps = {
  brand: { language: "fr", name: "Maison Colline" },
  code: "482913",
  purpose: "signIn",
} satisfies Parameters<typeof CustomerCode>[0];

export default CustomerCode;
