import type { Router } from "@teyik0/furin/link";

import { requireMember } from "./api";

export const navigateTo = async (navigate: Router["navigate"], url: string) => {
  const target = new URL(url, window.location.origin);
  if (target.origin !== window.location.origin) {
    window.location.assign(target);
    return;
  }
  await navigate(`${target.pathname}${target.search}`);
};

export const finishSignIn = async (
  navigate: Router["navigate"],
  data: object,
) => {
  if ("twoFactorRedirect" in data && data.twoFactorRedirect) {
    await navigate(`/two-factor${window.location.search}`);
    return;
  }
  if ("url" in data && typeof data.url === "string") {
    await navigateTo(navigate, data.url);
    return;
  }
  const denied = await requireMember();
  if (denied) {
    return denied;
  }
  await navigate("/");
};
