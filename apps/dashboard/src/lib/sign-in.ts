import type { Router } from "@teyik0/furin/link";

import { landingPath } from "./api";

export const INVITATION_PATH = "/invitation/";

export const navigateTo = async (navigate: Router["navigate"], url: string) => {
  const target = new URL(url, window.location.origin);
  if (target.origin !== window.location.origin) {
    window.location.assign(target);
    return;
  }
  await navigate(`${target.pathname}${target.search}`);
};

export const invitationIn = (returnTo?: string | null) =>
  returnTo?.startsWith(INVITATION_PATH) ? returnTo : null;

export const invitationToReturnTo = () =>
  invitationIn(new URLSearchParams(window.location.search).get("returnTo"));

export const finishSignIn = async (
  navigate: Router["navigate"],
  data: object,
  invitation = invitationToReturnTo(),
) => {
  if ("twoFactorRedirect" in data && data.twoFactorRedirect) {
    await navigate(
      invitation
        ? `/two-factor?${new URLSearchParams({ returnTo: invitation })}`
        : `/two-factor${window.location.search}`,
    );
    return;
  }
  if (invitation) {
    window.location.assign(invitation);
    return;
  }
  if ("url" in data && typeof data.url === "string") {
    await navigateTo(navigate, data.url);
    return;
  }
  const landing = await landingPath();
  if ("error" in landing) {
    return landing.error;
  }
  await navigate(landing.path);
};
