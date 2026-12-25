import type * as PlatformModel from "@rechop/server/modules/platform/model";
import { Button } from "@rechop/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@rechop/ui/components/dropdown-menu";
import { Link } from "@teyik0/furin/link";
import { EllipsisIcon, MailIcon, ShieldCheckIcon } from "lucide-react";
import { useState } from "react";

import { roleLabel } from "../../(dashboard)/settings/team/constants";
import { Panel } from "../../../components/panel";
import { ROW_LINK } from "../../../components/row-link";
import { UserAvatar } from "../../../components/user-avatar";
import type { Confirmation } from "./action-dialog";
import { ActionDialog, ConfirmDialog } from "./action-dialog";
import { InvitationExpiry } from "./invitation-expiry";
import { InviteDialog } from "./invite-dialog";
import { cancellation, ONLY_OWNER, removal, roleChange } from "./team-actions";

export function MerchantTeam({
  sheet: { invitations, members, merchant },
}: {
  sheet: PlatformModel.merchantSheet;
}) {
  const organization = { id: merchant.id, name: merchant.name };
  const owners = members.filter(({ role }) => role === "owner").length;
  return (
    <Panel
      action={
        <InviteDialog
          action="Invite"
          className="ml-auto"
          organization={organization}
        />
      }
      title="Team"
    >
      <ul className="divide-y">
        {members.map((member) => (
          <MemberRow
            key={member.id}
            lastOwner={member.role === "owner" && owners === 1}
            member={member}
            organization={organization}
          />
        ))}
        {invitations.map((invitation) => (
          <li
            className="flex items-center gap-3 px-4 py-2.5"
            key={invitation.id}
          >
            <span className="bg-muted text-muted-foreground grid size-8 shrink-0 place-items-center rounded-full">
              <MailIcon aria-hidden="true" className="size-4" />
            </span>
            <div className="grid min-w-0 flex-1 text-sm">
              <span className="truncate font-medium">{invitation.email}</span>
              <InvitationExpiry {...invitation} />
            </div>
            {invitation.admin ? null : (
              <ActionDialog
                {...cancellation({ ...invitation, organization })}
                trigger="Cancel"
              />
            )}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function MemberRow({
  lastOwner,
  member,
  organization,
}: {
  lastOwner: boolean;
  member: PlatformModel.merchantMember;
  organization: PlatformModel.organization;
}) {
  const { admin, email, id, name, role, twoFactorEnabled, userId } = member;
  return (
    <li className="hover:bg-primary/5 has-[a:focus-visible]:bg-primary/5 relative flex items-center gap-3 px-4 py-2.5">
      <UserAvatar user={{ id, name, email, image: null }} />
      <div className="grid min-w-0 flex-1 text-sm">
        <Link
          className={`truncate font-medium ${ROW_LINK}`}
          params={{ id: userId }}
          to="/platform/users/:id"
        >
          {name || email}
        </Link>
        <span className="text-muted-foreground truncate text-xs">
          {roleLabel(role)} · {email}
        </span>
      </div>
      {twoFactorEnabled ? (
        <span className="text-muted-foreground inline-flex shrink-0 items-center gap-1 text-xs">
          <ShieldCheckIcon aria-hidden="true" className="size-3.5" />
          2FA on
        </span>
      ) : (
        <span className="text-warning shrink-0 text-xs font-medium">
          2FA off
        </span>
      )}
      {admin ? null : (
        <MemberMenu
          lastOwner={lastOwner}
          membership={{ email, name, organization, role, userId }}
        />
      )}
    </li>
  );
}

function MemberMenu({
  lastOwner,
  membership,
}: {
  lastOwner: boolean;
  membership: Parameters<typeof roleChange>[0];
}) {
  const [asked, setAsked] = useState<Confirmation | null>(null);
  const change = roleChange(membership);
  const remove = removal(membership);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger
          render={
            <Button
              aria-label={`Actions on ${membership.name || membership.email}`}
              className="relative -mr-1.5"
              size="icon-sm"
              variant="ghost"
            />
          }
        >
          <EllipsisIcon />
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-52">
          {lastOwner ? (
            <p className="text-muted-foreground px-1.5 py-1 text-xs text-pretty">
              {ONLY_OWNER}
            </p>
          ) : null}
          <DropdownMenuItem
            disabled={lastOwner}
            onClick={() => setAsked(change)}
          >
            {change.action}…
          </DropdownMenuItem>
          <DropdownMenuItem
            disabled={lastOwner}
            onClick={() => setAsked(remove)}
            variant="destructive"
          >
            {remove.action}…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {asked ? (
        <ConfirmDialog {...asked} onClose={() => setAsked(null)} />
      ) : null}
    </>
  );
}
