import type { Rechop } from "@rechop/sdk";
import { useCart, useCheckout } from "@rechop/sdk/react";

export const useLines = (rechop: Rechop): number =>
  useCart(rechop).items.length;

export const useReady = (rechop: Rechop): boolean =>
  useCheckout(rechop, {
    locale: "fr",
    store: { shipping: [] },
    termsId: null,
    pages: { thanks: "/thanks", cart: "/cart", withdrawal: "/withdrawal" },
  }).ready;
