import type * as OrganizationModel from "@rechop/server/modules/organizations/model";
import type * as PlatformModel from "@rechop/server/modules/platform/model";
import { toast } from "sonner";

import { roleLabel } from "../../(dashboard)/settings/team/constants";
import { problemLines } from "../../../components/toaster";
import { api } from "../../../lib/api";
import type { Confirmation } from "./action-dialog";

export const ONLY_OWNER = "Only owner: add another one first.";
export const TEAM_REASON = "Asked by the owner, on the phone";

interface Membership {
  email: string;
  name: string;
  organization: PlatformModel.organization;
  role: OrganizationModel.memberRole;
  userId: string;
}

export const toastChange = (done: string, ownersEmailed: boolean) =>
  ownersEmailed
    ? toast.success(`${done} We emailed the owners.`)
    : toast.warning(
        `${done} But the email to the owners did not leave: tell them yourself.`,
      );

const memberRoute = ({ organization, userId }: Membership) =>
  api.platform.merchants({ id: organization.id }).members({ userId });

export const roleChange = (membership: Membership): Confirmation => {
  const { email, organization, role } = membership;
  const name = membership.name || email;
  const next = role === "owner" ? "member" : "owner";
  const words = next === "owner" ? "an owner" : "a member";
  return {
    action: `Make ${roleLabel(next)}`,
    asksReason: true,
    children: (
      <>
        <span className="text-foreground font-medium">
          Did an owner ask for this?
        </span>
        <span>
          {next === "owner"
            ? `${name} will manage the team, the API keys and the payments of ${organization.name}, and can remove its other owners.`
            : `${name} will no longer manage the team, the API keys or the payments of ${organization.name}. The invitations they sent stop working.`}{" "}
          Every owner gets an email.
        </span>
      </>
    ),
    onConfirm: async (body) => {
      const { data, error } = await memberRoute(membership).patch({
        ...body,
        role: next,
      });
      if (error) {
        return problemLines(error.value).join(" ");
      }
      toastChange(
        `${name} is now ${words} of ${organization.name}.`,
        data.ownersEmailed,
      );
    },
    reasonExample: TEAM_REASON,
    title: `Make ${name} ${next === "owner" ? "an Owner" : "a Member"}?`,
  };
};

export const removal = (
  membership: Membership,
  onRemoved?: () => Promise<unknown>,
): Confirmation => {
  const { email, organization } = membership;
  const name = membership.name || email;
  return {
    action: "Remove",
    asksReason: true,
    children: (
      <>
        <span className="text-foreground font-medium">
          Did an owner ask for this?
        </span>
        <span>
          {name} loses access to {organization.name} at once, with the API keys
          and the assistants opened for it. Their account stays. Every owner
          gets an email.
        </span>
      </>
    ),
    destructive: true,
    onConfirm: async (body) => {
      const { data, error } = await memberRoute(membership).delete(body);
      if (error) {
        return problemLines(error.value).join(" ");
      }
      toastChange(
        `${name} no longer has access to ${organization.name}.`,
        data.ownersEmailed,
      );
      await onRemoved?.();
    },
    reasonExample: TEAM_REASON,
    title: `Remove ${name} From ${organization.name}?`,
  };
};

export const cancellation = ({
  email,
  id: invitationId,
  organization,
}: Pick<OrganizationModel.teamInvitation, "email" | "id"> & {
  organization: PlatformModel.organization;
}): Confirmation => ({
  action: "Cancel Invitation",
  children: `The link sent to ${email} stops working. You can invite them again.`,
  destructive: true,
  onConfirm: async () => {
    const { error } = await api.platform
      .merchants({ id: organization.id })
      .invitations({ invitationId })
      .delete();
    if (error) {
      return problemLines(error.value).join(" ");
    }
    toast.success(`The invitation to ${organization.name} is cancelled.`);
  },
  title: `Cancel the Invitation to ${organization.name}?`,
});
