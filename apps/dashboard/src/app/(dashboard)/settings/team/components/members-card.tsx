import type * as OrganizationModel from "@rechop/server/modules/organizations/model";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@rechop/ui/components/alert-dialog";
import { Badge } from "@rechop/ui/components/badge";
import { Button } from "@rechop/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
} from "@rechop/ui/components/dropdown-menu";
import { useRouter } from "@teyik0/furin/link";
import { ChevronDownIcon } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import type { Organization } from "../../../../../components/organization-switcher";
import { SettingsCard } from "../../../../../components/settings-card";
import { UserAvatar } from "../../../../../components/user-avatar";
import { authClient } from "../../../../../lib/api";
import { formatAgo, formatList, plural } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import { roleLabel, ROLES } from "../constants";
import { InviteDialog } from "./invite-dialog";
import { toastTeamError } from "./team-error";

type Member = OrganizationModel.teamMember;

export function MembersCard({
  apiKeys,
  me,
  members,
  organization,
}: {
  apiKeys: OrganizationModel.apiKeyItem[];
  me: OrganizationModel.team["me"];
  members: Member[];
  organization: Pick<Organization, "id" | "name">;
}) {
  const { refresh } = useRouter();
  const [pending, startTransition] = useTransition();
  const [leaving, setLeaving] = useState<Member | null>(null);
  const canManage = me.role === "owner";
  const owners = members.filter(({ role }) => role === "owner").length;

  const changeRole = (member: Member, role: OrganizationModel.memberRole) =>
    startTransition(async () => {
      const { error } = await authClient.organization.updateMemberRole({
        memberId: member.id,
        role,
        organizationId: organization.id,
      });
      if (error) {
        toastTeamError(error);
        return;
      }
      toast.success(
        role === "owner"
          ? m.team_role_now_owner({ name: member.name })
          : m.team_role_now_member({ name: member.name }),
      );
      await refresh();
    });

  const remove = (member: Member) =>
    startTransition(async () => {
      const mine = member.userId === me.id;
      const { error } = mine
        ? await authClient.organization.leave({
            organizationId: organization.id,
          })
        : await authClient.organization.removeMember({
            memberIdOrEmail: member.id,
            organizationId: organization.id,
          });
      if (error) {
        toastTeamError(error);
        return;
      }
      if (mine) {
        window.location.assign("/select-organization");
        return;
      }
      setLeaving(null);
      toast.success(m.team_access_removed({ name: member.name }));
      await refresh();
    });

  return (
    <SettingsCard
      action={
        canManage ? <InviteDialog organizationId={organization.id} /> : null
      }
      description={[
        m.team_members_note({ organization: organization.name }),
        canManage ? "" : m.team_members_owner(),
      ].join(" ")}
      title={m.team_members()}
    >
      <ul className="divide-y border-t">
        {members.map((member) => (
          <MemberRow
            canManage={canManage}
            key={member.id}
            lastOwner={member.role === "owner" && owners === 1}
            member={member}
            mine={member.userId === me.id}
            onLeave={() => setLeaving(member)}
            onRole={(role) => changeRole(member, role)}
            pending={pending}
          />
        ))}
      </ul>

      <AlertDialog
        onOpenChange={(open) => (open ? null : setLeaving(null))}
        open={leaving !== null}
      >
        <AlertDialogContent>
          {leaving ? (
            <>
              <AlertDialogHeader>
                <AlertDialogTitle>
                  {leaving.userId === me.id
                    ? m.team_leave_title({ organization: organization.name })
                    : m.team_remove_title({ name: leaving.name })}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {consequences(leaving, apiKeys, leaving.userId === me.id)}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={pending}>
                  {m.common_cancel()}
                </AlertDialogCancel>
                <AlertDialogAction
                  disabled={pending}
                  onClick={() => remove(leaving)}
                  variant="destructive"
                >
                  {leaving.userId === me.id
                    ? m.team_leave()
                    : m.common_remove()}
                </AlertDialogAction>
              </AlertDialogFooter>
            </>
          ) : null}
        </AlertDialogContent>
      </AlertDialog>
    </SettingsCard>
  );
}

function MemberRow({
  canManage,
  lastOwner,
  member,
  mine,
  onLeave,
  onRole,
  pending,
}: {
  canManage: boolean;
  lastOwner: boolean;
  member: Member;
  mine: boolean;
  onLeave: () => void;
  onRole: (role: OrganizationModel.memberRole) => void;
  pending: boolean;
}) {
  return (
    <li className="flex flex-wrap items-center gap-3 px-4 py-3">
      <UserAvatar
        className="size-8 text-xs"
        user={{ ...member, id: member.userId }}
      />
      <div className="grid min-w-48 flex-1 gap-0.5 text-sm">
        <span className="flex flex-wrap items-center gap-2 font-medium">
          <span className="truncate">{member.name}</span>
          {mine ? (
            <Badge className="rounded-md" variant="secondary">
              {m.team_you()}
            </Badge>
          ) : null}
          {member.twoFactorEnabled ? null : (
            <Badge className="rounded-md" variant="destructive">
              {m.team_no_two_factor()}
            </Badge>
          )}
        </span>
        <span
          className="text-muted-foreground truncate text-xs"
          suppressHydrationWarning
        >
          {member.email} · {activity(member)}
        </span>
        {mine && lastOwner ? (
          <span className="text-muted-foreground text-xs">
            {m.team_last_owner()}
          </span>
        ) : null}
      </div>
      {canManage ? (
        <RoleMenu
          disabled={pending || lastOwner}
          member={member}
          onChange={onRole}
        />
      ) : (
        <span className="text-muted-foreground text-sm">
          {roleLabel(member.role)}
        </span>
      )}
      {mine || canManage ? (
        <Button
          aria-label={
            mine
              ? m.team_leave_team()
              : m.team_remove_name({ name: member.name })
          }
          disabled={pending || lastOwner}
          onClick={onLeave}
          size="sm"
          variant="outline"
        >
          {mine ? m.team_leave() : m.common_remove()}
        </Button>
      ) : null}
    </li>
  );
}

function RoleMenu({
  disabled,
  member,
  onChange,
}: {
  disabled: boolean;
  member: Member;
  onChange: (role: OrganizationModel.memberRole) => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        render={
          <Button
            aria-label={m.team_role_of({ name: member.name })}
            disabled={disabled}
            size="sm"
            variant="outline"
          />
        }
      >
        {roleLabel(member.role)}
        <ChevronDownIcon className="text-muted-foreground" />
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end" className="w-72">
        <DropdownMenuRadioGroup
          onValueChange={(next: OrganizationModel.memberRole) =>
            next === member.role ? null : onChange(next)
          }
          value={member.role}
        >
          {ROLES.map(({ description, label, value }) => (
            <DropdownMenuRadioItem key={value} value={value}>
              <span className="grid gap-0.5">
                <span className="font-medium">{label()}</span>
                <span className="text-muted-foreground text-xs text-pretty">
                  {description()}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const activity = ({ lastActiveAt, twoFactorEnabled }: Member) => {
  if (!twoFactorEnabled) {
    return m.team_no_access();
  }
  return lastActiveAt
    ? m.team_signed_in({ ago: formatAgo(lastActiveAt) })
    : m.team_never_signed_in();
};

const consequences = (
  member: Member,
  apiKeys: OrganizationModel.apiKeyItem[],
  mine: boolean,
) => {
  const created = apiKeys.filter(
    ({ createdBy }) => createdBy?.id === member.userId,
  );
  const names = formatList(
    created.map(({ name }) => name ?? m.team_key_unnamed()),
  );
  const keys = { ...plural(created.length), names };
  return [
    mine ? m.team_leave_detail() : m.team_remove_detail({ name: member.name }),
    created.length > 0 &&
      (mine ? m.team_leave_keys(keys) : m.team_remove_keys(keys)),
    !mine && created.length < apiKeys.length && m.team_other_keys(),
  ]
    .filter(Boolean)
    .join(" ");
};
