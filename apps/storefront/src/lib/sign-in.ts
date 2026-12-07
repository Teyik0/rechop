import type { Router } from "@teyik0/furin/link";
import { useSyncExternalStore } from "react";

import { authClient } from "./auth";
import { CART_CHANGE } from "./cart";

const noSubscription = () => () => undefined;

export const useSearch = () =>
  useSyncExternalStore(
    noSubscription,
    () => window.location.search,
    () => "",
  );

export const inOAuthFlow = () =>
  new URLSearchParams(window.location.search).has("sig");

const returnPath = () => {
  const retour = new URLSearchParams(window.location.search).get("retour");
  const target = URL.parse(retour ?? "/compte", window.location.origin);
  return target?.origin === window.location.origin &&
    !target.pathname.startsWith("//")
    ? `${target.pathname}${target.search}${target.hash}`
    : "/compte";
};

export const afterSignInURL = () =>
  inOAuthFlow()
    ? `${window.location.origin}/autorisation${window.location.search}`
    : `${window.location.origin}${returnPath()}`;

export const toVerification = async (
  navigate: Router["navigate"],
  email: string,
) => {
  const search = new URLSearchParams(window.location.search);
  search.set("email", email);
  await navigate(`/inscription/verification?${search.toString()}`);
};

export const finishSignIn = async (
  navigate: Router["navigate"],
  data: object,
) => {
  if ("twoFactorRedirect" in data && data.twoFactorRedirect) {
    await navigate(`/connexion/2fa${window.location.search}`);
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
    errorCallbackURL: `${window.location.origin}/connexion${window.location.search}`,
  });
  return error?.message;
};
