import { PLATFORM } from "@rechop/emails/src/_components/brand";
import TeamChanged, {
  teamChangedSubject,
} from "@rechop/emails/src/team-changed";
import { sender } from "@rechop/server/lib/brand";
import { env } from "@rechop/server/lib/env";
import { log } from "evlog";
import { Resend } from "resend";

import { teamLanguage } from "../../locales/helpers/email-language";
import type * as OrganizationModel from "../../organizations/model";

const resend = new Resend(env.RESEND_API_KEY);

export const tellOwners = async (
  change: Parameters<typeof TeamChanged>[0]["change"],
  {
    email,
    id,
    organization,
    organizationId,
    owners,
    role,
  }: Pick<OrganizationModel.teamInvitation, "email" | "id" | "role"> & {
    organization: string;
    organizationId: string;
    owners: string[];
  },
) => {
  const language = await teamLanguage(organizationId);
  const { error } = await resend.emails.send({
    from: sender(PLATFORM),
    to: owners,
    subject: teamChangedSubject(language),
    react: (
      <TeamChanged
        change={change}
        email={email}
        language={language}
        organization={organization}
        owner={role === "owner"}
        teamLink={new URL("/settings/team", env.DASHBOARD_URL).href}
      />
    ),
  });
  if (error) {
    log.error({
      action: "team_change_notice",
      change,
      id,
      error: error.message,
    });
  }
  return !error;
};
