import type * as PlatformModel from "@rechop/server/modules/platform/model";
import { Link, useRouter } from "@teyik0/furin/link";
import type { ReactNode } from "react";

import { roleLabel } from "../../../(dashboard)/settings/team/constants";
import { Panel } from "../../../../components/panel";
import { ActionDialog } from "../../components/action-dialog";
import { InvitationExpiry } from "../../components/invitation-expiry";
import { InviteDialog } from "../../components/invite-dialog";
import {
  cancellation,
  ONLY_OWNER,
  removal,
  roleChange,
} from "../../components/team-actions";

export function Organizations({ sheet }: { sheet: PlatformModel.userSheet }) {
  const { fromDashboard, invitations, joinable, lastOwnerOf, user } = sheet;
  const { admin, email, name, organizations } = user;
  const { navigate } = useRouter();
  const disappears = !fromDashboard && organizations.length === 1;
  return (
    <Panel title="Organizations">
      {organizations.length || invitations.length ? (
        <ul className="divide-y">
          {organizations.map(({ role, ...organization }) => {
            const membership = {
              email,
              name,
              organization,
              role,
              userId: user.id,
            };
            const lastOwner = lastOwnerOf.includes(organization.id);
            return (
              <Row
                key={organization.id}
                note={
                  <span className="text-muted-foreground text-xs">
                    {roleLabel(role)}
                    {lastOwner && !admin ? ` · ${ONLY_OWNER}` : null}
                  </span>
                }
                organization={organization}
              >
                {admin ? null : (
                  <>
                    <ActionDialog
                      {...roleChange(membership)}
                      disabled={lastOwner}
                    />
                    <ActionDialog
                      {...removal(membership, async () => {
                        if (disappears) {
                          await navigate("/platform/users");
                        }
                      })}
                      disabled={lastOwner}
                    />
                  </>
                )}
              </Row>
            );
          })}
          {invitations.map(({ organization, ...invitation }) => (
            <Row
              key={invitation.id}
              note={<InvitationExpiry {...invitation} />}
              organization={organization}
            >
              {admin ? null : (
                <ActionDialog
                  {...cancellation({ id: invitation.id, email, organization })}
                  trigger="Cancel"
                />
              )}
            </Row>
          ))}
        </ul>
      ) : (
        <p className="text-muted-foreground px-4 py-3.5 text-sm">
          {admin ? "Rechop team, no organization needed." : "No organization."}
        </p>
      )}
      {joinable.length ? (
        <div className="border-t px-4 py-3">
          <InviteDialog
            action="Add to Organization"
            joinable={joinable}
            user={user}
          />
        </div>
      ) : null}
    </Panel>
  );
}

function Row({
  children,
  note,
  organization: { id, name },
}: {
  children: ReactNode;
  note: ReactNode;
  organization: PlatformModel.organization;
}) {
  return (
    <li className="flex flex-wrap items-center gap-2 px-4 py-2.5 text-sm">
      <div className="grid min-w-40 flex-1 gap-0.5">
        <Link
          className="w-fit max-w-full truncate font-medium underline-offset-4 hover:underline"
          params={{ id }}
          to="/platform/:id"
        >
          {name}
        </Link>
        {note}
      </div>
      <div className="flex gap-2 empty:hidden">{children}</div>
    </li>
  );
}
