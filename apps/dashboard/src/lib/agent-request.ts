import type { Router } from "@teyik0/furin/link";
import { useSyncExternalStore } from "react";

import { authClient } from "./api";
import { navigateTo } from "./navigate-to";

const SIGNED_NAMES = "ba_param";

export const agentRequestIn = (search: string) => {
  const params = new URLSearchParams(search);
  const signed = new Set(params.getAll(SIGNED_NAMES));
  if (!(params.has("sig") && signed.size)) {
    return "";
  }
  const kept = [...params].filter(
    ([key]) => key === "sig" || key === SIGNED_NAMES || signed.has(key),
  );
  return `?${new URLSearchParams(kept)}`;
};

export const agentRequest = () => agentRequestIn(window.location.search);

const noSubscription = () => () => undefined;

export const useAgentRequest = () =>
  useSyncExternalStore(noSubscription, agentRequest, () => "");

export const continueToAgent = async (navigate: Router["navigate"]) => {
  const { data, error } = await authClient.oauth2.continue({ postLogin: true });
  if (error) {
    return false;
  }
  await navigateTo(navigate, data.url);
  return true;
};

export const useAgentLink = () => {
  const request = useAgentRequest();
  return (path: string): string => `${path}${request}`;
};
