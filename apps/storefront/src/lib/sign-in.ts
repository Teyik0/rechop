import { getLocale } from "@teyik0/furin";
import type { Router } from "@teyik0/furin/link";
import { useSyncExternalStore } from "react";

import { isLocale } from "../paraglide/runtime";
import { authClient } from "./auth";
import { CART_CHANGE } from "./cart";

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

export const inOAuthFlow = () =>
  new URLSearchParams(window.location.search).has("sig");

export const localURL = (path: string) =>
  `${window.location.origin}/${getLocale()}${path}`;

const withoutLocale = (pathname: string) => {
  const [, first, ...rest] = pathname.split("/");
  return isLocale(first) ? `/${rest.join("/")}` : pathname;
};

const returnPath = () => {
  const returnTo = new URLSearchParams(window.location.search).get("returnTo");
  const target = URL.parse(returnTo ?? "/account", window.location.origin);
  const path = target && withoutLocale(target.pathname);
  return target?.origin === window.location.origin &&
    path &&
    !path.startsWith("//")
    ? `${path}${target.search}${target.hash}`
    : "/account";
};

export const afterSignInURL = () =>
  inOAuthFlow()
    ? localURL(`/consent${window.location.search}`)
    : localURL(returnPath());

export const toVerification = async (
  navigate: Router["navigate"],
  email: string,
) => {
  const search = new URLSearchParams(window.location.search);
  search.set("email", email);
  await navigate(`/sign-up/verification?${search.toString()}`);
};

export const finishSignIn = async (
  navigate: Router["navigate"],
  data: object,
) => {
  if ("twoFactorRedirect" in data && data.twoFactorRedirect) {
    await navigate(`/sign-in/2fa${window.location.search}`);
    return;
  }
  if (inOAuthFlow() && "url" in data && typeof data.url === "string") {
    window.location.assign(data.url);
    return;
  }
  if (inOAuthFlow()) {
    window.location.assign(afterSignInURL());
    return;
  }
  window.dispatchEvent(new Event(CART_CHANGE));
  await navigate(returnPath());
};

export const signInWithGoogle = async () => {
  const { error } = await authClient.signIn.social({
    provider: "google",
    callbackURL: afterSignInURL(),
    errorCallbackURL: localURL(`/sign-in${window.location.search}`),
  });
  return error?.message;
};
