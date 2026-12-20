import { authClient } from "../../../../../lib/api";

export const join = async (invitationId: string, proof: string) => {
  const { error } = await authClient.organization.acceptInvitation(
    { invitationId },
    { body: { proof } },
  );
  if (error) {
    return error.status < 500 && error.message
      ? error.message
      : "Couldn’t join the team. Reload the page and try again.";
  }
  window.location.assign("/");
};
