import { Hr, Text } from "react-email";

import type { Brand } from "./_components/brand";
import { brandedSubject, PLATFORM } from "./_components/brand";
import { Button, divider, Layout, paragraph } from "./_components/layout";

const TEXTS = {
  en: {
    subject: "Confirm the deletion of your account",
    asked: `You asked to delete your ${PLATFORM} account.`,
    deleted:
      "Your profile, your passkeys and your connected devices are deleted at once. An account you may have as a customer of a store is another one: it is deleted from that store's site.",
    action: "Continue to the deletion",
    expires:
      "The link works for 24 hours, on a browser where you are signed in. Nothing is deleted before you confirm on that page.",
    ignore:
      "If you did not ask for this, ignore this email and change your password.",
  },
  fr: {
    subject: "Confirmez la suppression de votre compte",
    asked: `Vous avez demandé la suppression de votre compte ${PLATFORM}.`,
    deleted:
      "Votre profil, vos clés d'accès et vos appareils connectés sont supprimés aussitôt. Le compte que vous avez peut-être comme client d'une boutique est un autre compte : il se supprime depuis le site de cette boutique.",
    action: "Continuer vers la suppression",
    expires:
      "Le lien est valable 24 heures, dans un navigateur où vous êtes connecté. Rien n'est supprimé avant votre confirmation sur cette page.",
    ignore:
      "Si vous n'êtes pas à l'origine de cette demande, ignorez cet e-mail et changez votre mot de passe.",
  },
};

export const deleteAccountSubject = (brand: Brand) =>
  brandedSubject(brand, TEXTS[brand.language].subject);

function DeleteAccount({
  brand,
  confirmLink,
}: {
  brand: Brand;
  confirmLink: string;
}) {
  const texts = TEXTS[brand.language];
  return (
    <Layout brand={brand} preview={deleteAccountSubject(brand)}>
      <Text className={paragraph}>{texts.asked}</Text>
      <Text className={paragraph}>{texts.deleted}</Text>
      <Button href={confirmLink}>{texts.action}</Button>
      <Text className={paragraph}>{texts.expires}</Text>
      <Hr className={divider} />
      <Text className={paragraph}>{texts.ignore}</Text>
    </Layout>
  );
}

DeleteAccount.PreviewProps = {
  brand: { language: "fr", name: "Rechop" },
  confirmLink: "https://dashboard.rechop.app/account/delete?token=example",
} satisfies Parameters<typeof DeleteAccount>[0];

export default DeleteAccount;
