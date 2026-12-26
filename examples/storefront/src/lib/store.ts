import type { Locale, Store } from "./rechop";
import { rechop, STORE_ID } from "./rechop";

const KEPT_MS = 60_000;

let kept: { at: number; store: Store } | undefined;

const readStore = async () => {
  const { data, error } = await rechop.GET("/stores/{storeId}/profile", {
    params: { path: { storeId: STORE_ID } },
  });
  if (error) {
    throw new Error(
      `The store ${STORE_ID} could not be read: ${error.detail ?? error.title}`,
    );
  }
  return data;
};

export const storeProfile = async () => {
  if (kept && Date.now() - kept.at <= KEPT_MS) {
    return kept.store;
  }
  const store = await readStore();
  kept = { at: Date.now(), store };
  return store;
};

export const defaultLocale = (store: Store): Locale =>
  store.locales.find(({ isDefault }) => isDefault)?.code ??
  store.locales[0]?.code ??
  "fr";

export const localeOf = (store: Store, typed: string | undefined) => {
  if (typed === undefined) {
    return defaultLocale(store);
  }
  return store.locales.find(({ code }) => code === typed)?.code;
};
