import type { Router } from "@teyik0/furin/link";

export const navigateTo = async (navigate: Router["navigate"], url: string) => {
  const target = new URL(url, window.location.origin);
  if (target.origin !== window.location.origin) {
    window.location.assign(target);
    return;
  }
  await navigate(`${target.pathname}${target.search}`);
};
