import type { itemsBody } from "@spice-world/server/modules/carts/model";

import { m } from "../paraglide/messages";

export type CartItems = itemsBody["items"];

const KEY = "spice-world:panier";

export const CART_CHANGE = "panier";

const storedCart = () => {
  try {
    return localStorage.getItem(KEY);
  } catch {
    return null;
  }
};

const cartCheck = async () => {
  try {
    const [{ itemsBody: schema }, { Value }] = await Promise.all([
      import("@spice-world/server/modules/carts/model"),
      import("typebox/value"),
    ]);
    return (items: unknown) => Value.Check(schema, { items });
  } catch {
    return null;
  }
};

export const guestItems = async (): Promise<CartItems | undefined> => {
  const stored = storedCart();
  if (!stored) {
    return [];
  }
  const check = await cartCheck();
  if (!check) {
    return undefined;
  }
  try {
    const items = JSON.parse(stored);
    return check(items) ? items : [];
  } catch {
    return [];
  }
};

export const saveGuestItems = (items: CartItems) => {
  try {
    if (items.length) {
      localStorage.setItem(KEY, JSON.stringify(items));
    } else {
      localStorage.removeItem(KEY);
    }
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(CART_CHANGE));
  return true;
};

export const keepQuoted = (
  items: CartItems,
  lines: readonly { variantId: string }[],
) =>
  lines.length >= items.length ||
  saveGuestItems(
    items.filter(({ variantId }) =>
      lines.some((line) => line.variantId === variantId),
    ),
  );

export const withGuestCart = <T>(run: () => Promise<T>): Promise<T> =>
  "locks" in navigator ? navigator.locks.request(KEY, run) : run();

export const withQuantity = (
  items: CartItems,
  variantId: string,
  quantity: number,
): CartItems => {
  if (!quantity) {
    return items.filter((item) => item.variantId !== variantId);
  }
  return items.some((item) => item.variantId === variantId)
    ? items.map((item) =>
        item.variantId === variantId ? { variantId, quantity } : item,
      )
    : [...items, { variantId, quantity }];
};

export const countOf = (items: readonly { quantity: number }[]) =>
  items.reduce((sum, { quantity }) => sum + quantity, 0);

const ERRORS: Record<string, () => string> = {
  ADDRESS_NOT_FOUND: m.cart_error_address_not_found,
  CART_EMPTY: m.cart_error_empty,
  CART_FULL: m.cart_error_full,
  DISCOUNT_ALREADY_USED: m.cart_error_discount_already_used,
  DISCOUNT_ATTEMPTS_EXCEEDED: m.cart_error_discount_attempts_exceeded,
  DISCOUNT_CODE_NOT_FOUND: m.cart_error_discount_not_found,
  DISCOUNT_EXHAUSTED: m.cart_error_discount_exhausted,
  DISCOUNT_HELD: m.cart_error_discount_held,
  DISCOUNT_NOT_APPLICABLE: m.cart_error_discount_not_applicable,
  INSUFFICIENT_STOCK: m.cart_error_insufficient_stock,
  ORDER_AMOUNT_TOO_LARGE: m.cart_error_order_amount_too_large,
  PRICE_CHANGED: m.cart_error_price_changed,
  QUANTITY_TOO_LARGE: m.cart_error_quantity_too_large,
  STRIPE_UNAVAILABLE: m.cart_error_stripe_unavailable,
  VARIANT_BUNDLE_ONLY: m.cart_error_variant_bundle_only,
  VARIANT_NOT_AVAILABLE: m.cart_error_variant_not_available,
};

export const stockError = (available: number, held: number) => {
  if (available <= held) {
    return held ? m.cart_stock_all_held() : m.cart_stock_none_left();
  }
  return held
    ? m.cart_stock_left_held({ available, held })
    : m.cart_stock_left({ available });
};

export const codeOf = (body: unknown) =>
  typeof body === "object" &&
  body !== null &&
  "code" in body &&
  typeof body.code === "string"
    ? body.code
    : undefined;

export const cartError = (code?: string) =>
  (code && ERRORS[code]?.()) || m.cart_error_unavailable();
