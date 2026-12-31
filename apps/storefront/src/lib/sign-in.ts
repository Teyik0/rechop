import { messageOf } from "@rechop/sdk";
import { useSyncExternalStore } from "react";

import { getLocale, isLocale } from "../paraglide/runtime";
import { sentences } from "./refusals";

const noSubscription = () => () => undefined;

export const useSearch = () =>
  useSyncExternalStore(
    noSubscription,
    () => window.location.search,
    () => "",
  );

export const useReturnSearch = (): "" | `?${string}` => {
  const returnTo = new URLSearchParams(useSearch()).get("returnTo");
  return returnTo ? `?${new URLSearchParams({ returnTo })}` : "";
};

const withoutLocale = (pathname: string) => {
  const [, first, ...rest] = pathname.split("/");
  return isLocale(first) ? `/${rest.join("/")}` : pathname;
};

export const returnPath = () => {
  const returnTo = new URLSearchParams(window.location.search).get("returnTo");
  const target = URL.parse(returnTo ?? "/account", window.location.origin);
  const path = target && withoutLocale(target.pathname);
  return target?.origin === window.location.origin &&
    path &&
    !path.startsWith("//")
    ? `${path}${target.search}${target.hash}`
    : "/account";
};

const GOOGLE_RETURN = "#rechop_google=";

const backFromGoogle =
  typeof window !== "undefined" &&
  window.location.hash.startsWith(GOOGLE_RETURN);

export const useBackFromGoogle = () =>
  useSyncExternalStore(
    noSubscription,
    () => backFromGoogle,
    () => false,
  );

export const accountError = (problem: { code?: string; detail?: string }) =>
  messageOf(problem, getLocale(), sentences());
