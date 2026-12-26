import type { Locale } from "./rechop";
import { rechop, STORE_ID } from "./rechop";

export const readLegal = async (locale: Locale) => {
  const { data, error } = await rechop.GET("/stores/{storeId}/legal", {
    params: { path: { storeId: STORE_ID }, query: { locale } },
  });
  if (error) {
    throw new Error(error.detail ?? error.title);
  }
  return data;
};
