import { Text } from "react-email";

import type { Language } from "./_components/brand";
import { PLATFORM } from "./_components/brand";
import { Button, Layout, paragraph } from "./_components/layout";

interface InvitationProps {
  email: string;
  expiresInDays: number;
  inviter: string;
  language: Language;
  link: string;
  organization: string;
  owner: boolean;
}

const TEXTS = {
  en: {
    title: (inviter: string, organization: string) =>
      `${inviter} invites you to join ${organization}`,
    on: ` on ${PLATFORM}`,
    member: (organization: string) =>
      `As a member, you will manage the orders, products and stocks of ${organization}.`,
    owner: (organization: string) =>
      `As an owner, you will manage the stores of ${organization}, its team and its API keys.`,
    join: (organization: string) => `Join ${organization}`,
    reserved: (email: string, days: number, inviter: string) =>
      `This link is for ${email} only and expires in ${days} days. You do not know ${inviter}? Ignore this email.`,
  },
  fr: {
    title: (inviter: string, organization: string) =>
      `${inviter} vous invite à rejoindre ${organization}`,
    on: ` sur ${PLATFORM}`,
    member: (organization: string) =>
      `En tant que membre, vous pourrez gérer les commandes, les produits et les stocks de ${organization}.`,
    owner: (organization: string) =>
      `En tant que propriétaire, vous pourrez gérer les boutiques de ${organization}, son équipe et ses clés API.`,
    join: (organization: string) => `Rejoindre ${organization}`,
    reserved: (email: string, days: number, inviter: string) =>
      `Ce lien est réservé à ${email} et expire dans ${days} jours. Vous ne connaissez pas ${inviter} ? Ignorez cet e-mail.`,
  },
};

export const invitationSubject = ({
  inviter,
  language,
  organization,
}: Pick<InvitationProps, "inviter" | "language" | "organization">) =>
  `${TEXTS[language].title(inviter, organization)}${inviter === PLATFORM ? "" : TEXTS[language].on}`;

function Invitation({
  email,
  expiresInDays,
  inviter,
  language,
  link,
  organization,
  owner,
}: InvitationProps) {
  const texts = TEXTS[language];
  const title = texts.title(inviter, organization);
  return (
    <Layout brand={{ language, name: PLATFORM }} preview={title}>
      <Text className="text-left text-xl leading-7 font-bold text-[#0d0906]">
        {title}
      </Text>
      <Text className={paragraph}>
        {owner ? texts.owner(organization) : texts.member(organization)}
      </Text>
      <Button href={link}>{texts.join(organization)}</Button>
      <Text className={paragraph}>
        {texts.reserved(email, expiresInDays, inviter)}
      </Text>
    </Layout>
  );
}

Invitation.PreviewProps = {
  email: "lea@maison-verdier.example",
  expiresInDays: 7,
  inviter: "Camille Verdier",
  language: "fr",
  link: "https://dashboard.rechop.app/invitation/1",
  organization: "Maison Verdier",
  owner: false,
} satisfies InvitationProps;

export default Invitation;
