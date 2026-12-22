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
import { formatAgo, formatList } from "../../../../../lib/format";
import { ROLES } from "../constants";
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
        `${member.name} is now ${role === "owner" ? "an owner" : "a member"}.`,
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
      toast.success(`${member.name} no longer has access.`);
      await refresh();
    });

  return (
    <SettingsCard
      action={
        canManage ? <InviteDialog organizationId={organization.id} /> : null
      }
      description={`Who has access to ${organization.name}.${canManage ? "" : " Only owners invite, remove or change roles."}`}
      title="Members"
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
                    ? `Leave ${organization.name}?`
                    : `Remove ${leaving.name}?`}
                </AlertDialogTitle>
                <AlertDialogDescription>
                  {consequences(leaving, apiKeys, leaving.userId === me.id)}
                </AlertDialogDescription>
              </AlertDialogHeader>
              <AlertDialogFooter>
                <AlertDialogCancel disabled={pending}>Cancel</AlertDialogCancel>
                <AlertDialogAction
                  disabled={pending}
                  onClick={() => remove(leaving)}
                  variant="destructive"
                >
                  {leaving.userId === me.id ? "Leave" : "Remove"}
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
              You
            </Badge>
          ) : null}
          {member.twoFactorEnabled ? null : (
            <Badge className="rounded-md" variant="destructive">
              Two-factor not set up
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
            You are the only owner. Make someone else an owner before you leave
            or change your role.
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
          aria-label={mine ? "Leave the team" : `Remove ${member.name}`}
          disabled={pending || lastOwner}
          onClick={onLeave}
          size="sm"
          variant="outline"
        >
          {mine ? "Leave" : "Remove"}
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
            aria-label={`Role of ${member.name}`}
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
                <span className="font-medium">{label}</span>
                <span className="text-muted-foreground text-xs text-pretty">
                  {description}
                </span>
              </span>
            </DropdownMenuRadioItem>
          ))}
        </DropdownMenuRadioGroup>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

const roleLabel = (role: OrganizationModel.memberRole) =>
  ROLES.find(({ value }) => value === role)?.label;

const activity = ({ lastActiveAt, twoFactorEnabled }: Member) => {
  if (!twoFactorEnabled) {
    return "No access until then";
  }
  return lastActiveAt
    ? `Signed in ${formatAgo(lastActiveAt)}`
    : "Never signed in";
};

const consequences = (
  member: Member,
  apiKeys: OrganizationModel.apiKeyItem[],
  mine: boolean,
) => {
  const created = apiKeys.filter(
    ({ createdBy }) => createdBy?.id === member.userId,
  );
  const names = formatList(created.map(({ name }) => name ?? "Unnamed"));
  const who = mine ? "you" : "they";
  return [
    mine
      ? "You lose access immediately, and your connected agents too."
      : `${member.name} loses access immediately, and their connected agents too.`,
    created.length > 0 &&
      `${created.length === 1 ? `The API key ${who} created stops` : `The ${created.length} API keys ${who} created stop`} working: ${names}.`,
    !mine &&
      created.length < apiKeys.length &&
      "The other API keys keep working: roll the ones they know.",
  ]
    .filter(Boolean)
    .join(" ");
};
