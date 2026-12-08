import { defaultLocaleOf } from "@spice-world/server/modules/locales/resolve";

import { api } from "./api";

export async function storeLocale() {
  const { data, error } = await api.locales.get();
  if (error) {
    throw error;
  }
  return defaultLocaleOf(data);
}
