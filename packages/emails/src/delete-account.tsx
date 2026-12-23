import { Hr, Text } from "react-email";

import type { Brand } from "./_components/brand";
import { brandedSubject, PLATFORM } from "./_components/brand";
import { Button, divider, Layout, paragraph } from "./_components/layout";

const TEXTS = {
  en: {
    subject: "Confirm the deletion of your account",
    asked: (name: string) =>
      `You asked to delete the account you use at ${name}.`,
    shared: `This account is a ${PLATFORM} account: it also signs you in to the other stores that run on ${PLATFORM}, and it is deleted for all of them.`,
    deleted:
      "Your profile, your carts, your passkeys and your connected devices are deleted at once. The orders you paid stay with each store, which the law requires to keep them.",
    action: "Continue to the deletion",
    expires:
      "The link works for 24 hours, on a browser where you are signed in. Nothing is deleted before you confirm on that page.",
    ignore:
      "If you did not ask for this, ignore this email and change your password.",
  },
  fr: {
    subject: "Confirmez la suppression de votre compte",
    asked: (name: string) =>
      `Vous avez demandé la suppression du compte que vous utilisez chez ${name}.`,
    shared: `Ce compte est un compte ${PLATFORM} : il vous connecte aussi aux autres boutiques qui utilisent ${PLATFORM}, et il est supprimé pour toutes.`,
    deleted:
      "Votre profil, vos paniers, vos clés d'accès et vos appareils connectés sont supprimés aussitôt. Les commandes payées restent chez chaque boutique, que la loi oblige à les conserver.",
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
      <Text className={paragraph}>{texts.asked(brand.name)}</Text>
      <Text className={paragraph}>{texts.shared}</Text>
      <Text className={paragraph}>{texts.deleted}</Text>
      <Button href={confirmLink}>{texts.action}</Button>
      <Text className={paragraph}>{texts.expires}</Text>
      <Hr className={divider} />
      <Text className={paragraph}>{texts.ignore}</Text>
    </Layout>
  );
}

DeleteAccount.PreviewProps = {
  brand: { language: "fr", name: "Spice World" },
  confirmLink: "https://spice-world.rechop.app/account/delete?token=example",
} satisfies Parameters<typeof DeleteAccount>[0];

export default DeleteAccount;
