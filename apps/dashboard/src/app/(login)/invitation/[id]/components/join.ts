import { authClient } from "../../../../../lib/api";
import { m } from "../../../../../paraglide/messages";

export const join = async (invitationId: string, proof: string) => {
  const { error } = await authClient.organization.acceptInvitation(
    { invitationId },
    { body: { proof } },
  );
  if (error) {
    return error.status < 500 && error.message
      ? error.message
      : m.auth_invitation_join_failed();
  }
  window.location.assign("/");
};
