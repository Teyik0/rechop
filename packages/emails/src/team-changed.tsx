import { Hr, Text } from "react-email";

import { brandedSubject, PLATFORM } from "./_components/brand";
import { Button, divider, Layout, paragraph } from "./_components/layout";

const brand = { language: "en", name: PLATFORM } as const;

export const teamChangedSubject = brandedSubject(brand, "Your team changed");

const CHANGES = {
  invited: (email: string, organization: string, role: string) =>
    `The Rechop team invited ${email} to join ${organization} as ${role}. Nothing opens for them until they accept.`,
  removed: (email: string, organization: string) =>
    `The Rechop team removed ${email} from ${organization}. They no longer have access, and the API keys and assistants they had there stopped working.`,
  role: (email: string, organization: string, role: string) =>
    `The Rechop team made ${email} ${role} of ${organization}.`,
};

function TeamChanged({
  change,
  email,
  organization,
  owner,
  teamLink,
}: {
  change: keyof typeof CHANGES;
  email: string;
  organization: string;
  owner: boolean;
  teamLink: string;
}) {
  return (
    <Layout brand={brand} preview={teamChangedSubject}>
      <Text className={paragraph}>
        {CHANGES[change](email, organization, owner ? "an owner" : "a member")}
      </Text>
      <Text className={paragraph}>
        We do this when an owner asks us to, or when no owner can be reached.
        Every owner of {organization} gets this email.
      </Text>
      <Button href={teamLink}>Review the Team</Button>
      <Hr className={divider} />
      <Text className={paragraph}>
        Nobody asked for this? An owner can undo it from the Team page. Then
        tell us, so we find out what happened.
      </Text>
    </Layout>
  );
}

TeamChanged.PreviewProps = {
  change: "invited",
  email: "lea@maison-verdier.example",
  organization: "Maison Verdier",
  owner: true,
  teamLink: "https://dashboard.rechop.app/settings/team",
} satisfies Parameters<typeof TeamChanged>[0];

export default TeamChanged;
