import type { Router } from "@teyik0/furin/link";

import { agentRequest, continueToAgent } from "./agent-request";
import { landingPath } from "./api";

export const INVITATION_PATH = "/invitation/";
const API_DOCS_SIGN_IN = "/api/openapi/login?";

const SIGN_IN_FAILURES = new Map([
  ["BANNED_USER", "This account is blocked. Contact Rechop to unblock it."],
  [
    "INVALID_TOKEN",
    "This sign-in link is invalid or has expired. Request a new one.",
  ],
]);

export const signInFailure = (code: string) =>
  SIGN_IN_FAILURES.get(code) ??
  "Couldn’t sign you in. Try again, or use another method.";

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

const askedPage = () =>
  new URLSearchParams(window.location.search).get("returnTo");

export const invitationToReturnTo = () => invitationIn(askedPage());

const pageToReturnTo = () => {
  const page = askedPage();
  return page?.startsWith(API_DOCS_SIGN_IN) ? page : invitationIn(page);
};

export const finishSignIn = async (
  navigate: Router["navigate"],
  data: object,
  returnTo = pageToReturnTo(),
) => {
  if ("twoFactorRedirect" in data && data.twoFactorRedirect) {
    await navigate(
      returnTo
        ? `/two-factor?${new URLSearchParams({ returnTo })}`
        : `/two-factor${window.location.search}`,
    );
    return;
  }
  if (returnTo) {
    window.location.assign(returnTo);
    return;
  }
  if ("url" in data && typeof data.url === "string") {
    await navigateTo(navigate, data.url);
    return;
  }
  if (agentRequest()) {
    return (await continueToAgent(navigate))
      ? undefined
      : "You’re signed in. Go back to your assistant and say “continue”.";
  }
  const landing = await landingPath();
  if ("error" in landing) {
    return landing.error;
  }
  await navigate(landing.path);
};
