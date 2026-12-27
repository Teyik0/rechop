import { Text } from "react-email";

import type { Brand, Language } from "./_components/brand";
import { brandedSubject } from "./_components/brand";
import { Layout, paragraph } from "./_components/layout";

export type CustomerEvent =
  "passwordChanged" | "accountDeleted" | "googleLinked";

const TEXTS = {
  en: {
    passwordChanged: {
      subject: "Your password was changed",
      what: (name: string) =>
        `The password of your account at ${name} was just changed, with a code sent to this address. Your other devices were signed out, and a Google account linked to it was removed.`,
      next: "If it was not you, ask for a code on the sign-in page of the store and choose a new password: it signs out every device again and removes a Google account linked to yours.",
    },
    accountDeleted: {
      subject: "Your account is deleted",
      what: (name: string) =>
        `Your account at ${name} was just deleted, with a code sent to this address: your name, your email address and your sign-in are gone.`,
      next: "The orders you paid stay with the store, which the law requires to keep them.",
    },
    googleLinked: {
      subject: "Google was linked to your account",
      what: (name: string) =>
        `A Google account was just linked to your account at ${name}: it now signs in to it without a password.`,
      next: "If it was not you, sign in on the store's website with a code sent by email, then remove Google from your account, or choose a new password: it removes Google too.",
    },
  },
  fr: {
    passwordChanged: {
      subject: "Votre mot de passe a changé",
      what: (name: string) =>
        `Le mot de passe de votre compte chez ${name} vient d'être changé, avec un code envoyé à cette adresse. Vos autres appareils ont été déconnectés, et un compte Google qui y était relié en a été retiré.`,
      next: "Si ce n'était pas vous, demandez un code sur la page de connexion de la boutique et choisissez un nouveau mot de passe : il déconnecte de nouveau tous les appareils et retire un compte Google relié au vôtre.",
    },
    accountDeleted: {
      subject: "Votre compte est supprimé",
      what: (name: string) =>
        `Votre compte chez ${name} vient d'être supprimé, avec un code envoyé à cette adresse : votre nom, votre adresse e-mail et votre connexion ont disparu.`,
      next: "Les commandes payées restent chez la boutique, que la loi oblige à les conserver.",
    },
    googleLinked: {
      subject: "Google a été relié à votre compte",
      what: (name: string) =>
        `Un compte Google vient d'être relié à votre compte chez ${name} : il permet maintenant de s'y connecter sans mot de passe.`,
      next: "Si ce n'était pas vous, connectez-vous sur le site de la boutique avec un code reçu par e-mail, puis retirez Google de votre compte, ou choisissez un nouveau mot de passe : il retire Google aussi.",
    },
  },
} satisfies Record<
  Language,
  Record<
    CustomerEvent,
    { subject: string; next: string; what: (name: string) => string }
  >
>;

export const customerNoticeSubject = (brand: Brand, event: CustomerEvent) =>
  brandedSubject(brand, TEXTS[brand.language][event].subject);

function CustomerNotice({
  brand,
  event,
}: {
  brand: Brand;
  event: CustomerEvent;
}) {
  const texts = TEXTS[brand.language][event];
  return (
    <Layout brand={brand} preview={customerNoticeSubject(brand, event)}>
      <Text className={paragraph}>{texts.what(brand.name)}</Text>
      <Text className={paragraph}>{texts.next}</Text>
    </Layout>
  );
}

CustomerNotice.PreviewProps = {
  brand: { language: "fr", name: "Maison Colline" },
  event: "passwordChanged",
} satisfies Parameters<typeof CustomerNotice>[0];

export default CustomerNotice;
