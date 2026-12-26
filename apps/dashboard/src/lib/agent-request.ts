import { useSyncExternalStore } from "react";

import { authClient } from "./api";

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

const continued = async () => {
  try {
    const { data } = await authClient.oauth2.continue({ postLogin: true });
    return data?.url ?? null;
  } catch {
    return null;
  }
};

export const continueToAgent = async () => {
  const url = await continued();
  if (!url) {
    return false;
  }
  window.location.assign(url);
  return true;
};

export const useAgentLink = () => {
  const request = useAgentRequest();
  return (path: string): string => `${path}${request}`;
};
