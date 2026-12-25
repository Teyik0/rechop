import { PLATFORM } from "@rechop/emails/src/_components/brand";
import Invitation from "@rechop/emails/src/invitation";
import { sender } from "@rechop/server/lib/brand";
import { env } from "@rechop/server/lib/env";
import { Resend } from "resend";

import { INVITATION_DAYS } from "../constants";
import type * as OrganizationModel from "../model";
import { invitationLink } from "./invitations";

const resend = new Resend(env.RESEND_API_KEY);

export const sendInvitation = async ({
  email,
  id,
  inviter,
  organization,
  role,
}: Pick<
  OrganizationModel.invitation,
  "email" | "id" | "inviter" | "organization"
> & { role: string }) => {
  const { error } = await resend.emails.send({
    from: sender(PLATFORM),
    to: [email],
    subject: `${inviter} vous invite à rejoindre ${organization}${inviter === PLATFORM ? "" : ` sur ${PLATFORM}`}`,
    react: (
      <Invitation
        email={email}
        expiresInDays={INVITATION_DAYS}
        inviter={inviter}
        link={invitationLink(id, email)}
        organization={organization}
        owner={role === "owner"}
      />
    ),
  });
  return error;
};
