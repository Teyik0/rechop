import type { Router } from "@teyik0/furin/link";

import { m } from "../paraglide/messages";
import { agentRequest, continueToAgent } from "./agent-request";
import { landingPath } from "./api";
import { openPage, pageUrl, withoutLocale } from "./links";

export const INVITATION_PATH = "/invitation/";
const API_DOCS_SIGN_IN = "/api/openapi/login?";

const SIGN_IN_FAILURES = new Map([
  ["BANNED_USER", m.auth_blocked],
  ["INVALID_TOKEN", m.auth_link_invalid],
]);

export const signInFailure = (code: string) =>
  (SIGN_IN_FAILURES.get(code) ?? m.auth_sign_in_refused)();

export const invitationIn = (returnTo?: string | null) => {
  const page = withoutLocale(returnTo ?? "");
  return page.startsWith(INVITATION_PATH) ? page : null;
};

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
    const invitation = invitationIn(returnTo);
    window.location.assign(invitation ? pageUrl(invitation) : returnTo);
    return;
  }
  if ("url" in data && typeof data.url === "string") {
    window.location.assign(data.url);
    return;
  }
  if (agentRequest()) {
    return (await continueToAgent()) ? undefined : m.auth_agent_say_continue();
  }
  const landing = await landingPath();
  if ("error" in landing) {
    return landing.error;
  }
  openPage(landing.path);
};
