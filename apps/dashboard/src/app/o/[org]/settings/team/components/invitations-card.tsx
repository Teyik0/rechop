import type * as OrganizationModel from "@rechop/server/modules/organizations/model";
import { Button } from "@rechop/ui/components/button";
import { useRouter } from "@teyik0/furin/link";
import { MailIcon } from "lucide-react";
import { useTransition } from "react";
import { toast } from "sonner";

import { SettingsCard } from "../../../../../../components/settings-card";
import { authClient } from "../../../../../../lib/api";
import { formatDate } from "../../../../../../lib/format";
import { m } from "../../../../../../paraglide/messages";
import { roleLabel } from "../constants";
import { toastTeamError } from "./team-error";

type Invitation = OrganizationModel.teamInvitation;

export function InvitationsCard({
  invitations,
  organizationId,
}: {
  invitations: Invitation[];
  organizationId: string;
}) {
  const { refresh } = useRouter();
  const [pending, startTransition] = useTransition();

  const resend = ({ email, role }: Invitation) =>
    startTransition(async () => {
      const { error } = await authClient.organization.inviteMember({
        email,
        role,
        organizationId,
      });
      if (error) {
        toastTeamError(error);
      } else {
        toast.success(m.team_invitation_resent({ email }));
      }
      await refresh();
    });

  const cancel = ({ email, id }: Invitation) =>
    startTransition(async () => {
      const { error } = await authClient.organization.cancelInvitation({
        invitationId: id,
      });
      if (error) {
        toastTeamError(error);
        return;
      }
      toast.success(m.team_invitation_stopped({ email }));
      await refresh();
    });

  return (
    <SettingsCard
      description={m.team_invitations_note()}
      title={m.team_invitations()}
    >
      {invitations.length === 0 ? (
        <p className="text-muted-foreground border-t px-4 py-3 text-sm">
          {m.team_invitations_none()}
        </p>
      ) : (
        <ul className="divide-y border-t">
          {invitations.map((invitation) => (
            <li
              className="flex flex-wrap items-center gap-3 px-4 py-3"
              key={invitation.id}
            >
              <span className="bg-muted text-muted-foreground grid size-8 shrink-0 place-items-center rounded-lg">
                <MailIcon aria-hidden="true" className="size-4" />
              </span>
              <div className="grid min-w-48 flex-1 gap-0.5 text-sm">
                <span className="truncate font-medium">{invitation.email}</span>
                <span
                  className="text-muted-foreground text-xs"
                  suppressHydrationWarning
                >
                  {roleLabel(invitation.role)} ·{" "}
                  {new Date(invitation.expiresAt) <= new Date()
                    ? m.team_invitation_expired({
                        date: formatDate(invitation.expiresAt),
                      })
                    : m.team_invitation_expires({
                        date: formatDate(invitation.expiresAt),
                      })}
                </span>
              </div>
              <Button
                aria-label={m.team_invitation_resend_to({
                  email: invitation.email,
                })}
                disabled={pending}
                onClick={() => resend(invitation)}
                size="sm"
                variant="outline"
              >
                {m.team_invitation_resend()}
              </Button>
              <Button
                aria-label={m.team_invitation_cancel_to({
                  email: invitation.email,
                })}
                disabled={pending}
                onClick={() => cancel(invitation)}
                size="sm"
                variant="outline"
              >
                {m.common_cancel()}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}
