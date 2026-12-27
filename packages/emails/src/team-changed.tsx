import { Hr, Text } from "react-email";

import type { Language } from "./_components/brand";
import { brandedSubject, PLATFORM } from "./_components/brand";
import { Button, divider, Layout, paragraph } from "./_components/layout";

interface TeamChangedProps {
  change: "invited" | "removed" | "role";
  email: string;
  language: Language;
  organization: string;
  owner: boolean;
  teamLink: string;
}

type Change = (email: string, organization: string, owner: boolean) => string;

const TEXTS = {
  en: {
    subject: "Your team changed",
    invited: (email, organization, owner) =>
      `The Rechop team invited ${email} to join ${organization} as ${owner ? "an owner" : "a member"}. Nothing opens for them until they accept.`,
    removed: (email, organization) =>
      `The Rechop team removed ${email} from ${organization}. They no longer have access, and the API keys and assistants they had there stopped working.`,
    role: (email, organization, owner) =>
      `The Rechop team made ${email} ${owner ? "an owner" : "a member"} of ${organization}.`,
    why: (organization) =>
      `We do this when an owner asks us to, or when no owner can be reached. Every owner of ${organization} gets this email.`,
    review: "Review the Team",
    undo: "Nobody asked for this? An owner can undo it from the Team page. Then tell us, so we find out what happened.",
  },
  fr: {
    subject: "Votre équipe a changé",
    invited: (email, organization, owner) =>
      `L'équipe Rechop a invité ${email} à rejoindre ${organization} en tant que ${owner ? "propriétaire" : "membre"}. Cette personne n'a accès à rien tant qu'elle n'a pas accepté.`,
    removed: (email, organization) =>
      `L'équipe Rechop a retiré ${email} de l'équipe ${organization}. Cette personne n'y a plus accès, et les clés API et les assistants qu'elle y avait ne fonctionnent plus.`,
    role: (email, organization, owner) =>
      `L'équipe Rechop a donné à ${email} le rôle de ${owner ? "propriétaire" : "membre"} dans l'équipe ${organization}.`,
    why: (organization) =>
      `Nous le faisons à la demande d'un propriétaire, ou quand aucun propriétaire n'est joignable. Tous les propriétaires de l'équipe ${organization} reçoivent cet e-mail.`,
    review: "Voir l'équipe",
    undo: "Personne ne l'a demandé ? Un propriétaire peut l'annuler depuis la page Équipe. Prévenez-nous ensuite, pour que nous cherchions ce qui s'est passé.",
  },
} satisfies Record<
  Language,
  Record<TeamChangedProps["change"], Change> & {
    review: string;
    subject: string;
    undo: string;
    why: (organization: string) => string;
  }
>;

export const teamChangedSubject = (language: Language) =>
  brandedSubject({ language, name: PLATFORM }, TEXTS[language].subject);

function TeamChanged({
  change,
  email,
  language,
  organization,
  owner,
  teamLink,
}: TeamChangedProps) {
  const texts = TEXTS[language];
  return (
    <Layout
      brand={{ language, name: PLATFORM }}
      preview={teamChangedSubject(language)}
    >
      <Text className={paragraph}>
        {texts[change](email, organization, owner)}
      </Text>
      <Text className={paragraph}>{texts.why(organization)}</Text>
      <Button href={teamLink}>{texts.review}</Button>
      <Hr className={divider} />
      <Text className={paragraph}>{texts.undo}</Text>
    </Layout>
  );
}

TeamChanged.PreviewProps = {
  change: "invited",
  email: "lea@maison-verdier.example",
  language: "fr",
  organization: "Maison Verdier",
  owner: true,
  teamLink: "https://dashboard.rechop.app/settings/team",
} satisfies TeamChangedProps;

export default TeamChanged;
