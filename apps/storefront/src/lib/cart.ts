import type { quoteBody } from "@rechop/server/modules/carts/model";

import { m } from "../paraglide/messages";

export type CartItems = quoteBody["items"];

const KEY = "spice-world:panier";
const CODE_KEY = "spice-world:code";
const ORDER_KEY = "spice-world:commande";

export const CART_CHANGE = "panier";

const stored = (key: string) => {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
};

const cartCheck = async () => {
  try {
    const [{ quoteBody: schema }, { Value }] = await Promise.all([
      import("@rechop/server/modules/carts/model"),
      import("typebox/value"),
    ]);
    return (cart: unknown): cart is quoteBody => Value.Check(schema, cart);
  } catch {
    return null;
  }
};

export const guestCart = async (): Promise<quoteBody | undefined> => {
  const kept = stored(KEY);
  const replaces = stored(ORDER_KEY);
  if (!kept) {
    return { items: [], ...(replaces && { replaces }) };
  }
  const check = await cartCheck();
  if (!check) {
    return undefined;
  }
  try {
    const items = JSON.parse(kept);
    const discountCode = stored(CODE_KEY);
    const cart = {
      items,
      ...(discountCode && { discountCode }),
      ...(replaces && { replaces }),
    };
    if (check(cart)) {
      return cart;
    }
    return { items: check({ items }) ? items : [] };
  } catch {
    return { items: [] };
  }
};

export const guestItems = async () => (await guestCart())?.items;

const store = (key: string, value: string | null) => {
  try {
    if (value) {
      localStorage.setItem(key, value);
    } else {
      localStorage.removeItem(key);
    }
  } catch {
    return false;
  }
  return true;
};

export const saveGuestItems = (items: CartItems) => {
  if (!store(KEY, items.length ? JSON.stringify(items) : null)) {
    return false;
  }
  window.dispatchEvent(new Event(CART_CHANGE));
  return true;
};

export const saveGuestCode = (code: string | null) => store(CODE_KEY, code);

export const saveGuestOrder = (orderId: string | null) =>
  store(ORDER_KEY, orderId);

export const closeGuestOrder = (orderId: string) => {
  if (stored(ORDER_KEY) === orderId) {
    saveGuestOrder(null);
    saveGuestCode(null);
    saveGuestItems([]);
  }
};

type CartItem = CartItems[number];

interface Chosen {
  optionId: string;
  quantity: number;
  variantId?: string | null;
}

export const itemKey = ({
  variantId,
  selections = [],
}: {
  selections?: readonly Chosen[];
  variantId: string;
}) =>
  [
    variantId,
    ...selections
      .map(
        (choice) =>
          `${choice.optionId}:${choice.variantId ?? "-"}:${choice.quantity}`,
      )
      .toSorted(),
  ].join(",");

export const itemOf = ({
  variantId,
  quantity,
  selections,
}: {
  quantity: number;
  selections: readonly Chosen[];
  variantId: string;
}): CartItem => ({
  variantId,
  quantity,
  ...(selections.length && {
    selections: selections.map((choice) => ({
      optionId: choice.optionId,
      quantity: choice.quantity,
      ...(choice.variantId && { variantId: choice.variantId }),
    })),
  }),
});

export const keepQuoted = (
  items: CartItems,
  lines: readonly { selections: readonly Chosen[]; variantId: string }[],
) =>
  lines.length >= items.length ||
  saveGuestItems(
    items.filter((item) =>
      lines.some((line) => itemKey(line) === itemKey(item)),
    ),
  );

export const withGuestCart = <T>(run: () => Promise<T>): Promise<T> =>
  "locks" in navigator ? navigator.locks.request(KEY, run) : run();

export const withQuantity = (
  items: CartItems,
  item: CartItem,
  quantity: number,
): CartItems => {
  const key = itemKey(item);
  if (!quantity) {
    return items.filter((held) => itemKey(held) !== key);
  }
  return items.some((held) => itemKey(held) === key)
    ? items.map((held) =>
        itemKey(held) === key ? { ...held, quantity } : held,
      )
    : [...items, { ...item, quantity }];
};

export const countOf = (
  items: readonly { giftOf?: string | null; quantity: number }[],
) =>
  items.reduce(
    (sum, { giftOf, quantity }) => (giftOf ? sum : sum + quantity),
    0,
  );

const ERRORS: Record<string, () => string> = {
  ADDRESS_NOT_FOUND: m.cart_error_address_not_found,
  CART_EMPTY: m.cart_error_empty,
  CART_FULL: m.cart_error_full,
  CHECKOUT_IN_PROGRESS: m.cart_error_checkout_in_progress,
  CHECKOUT_LIMIT_REACHED: m.cart_error_checkout_limit_reached,
  CHOICE_INCOMPLETE: m.cart_error_choice_incomplete,
  CHOICE_UNAVAILABLE: m.cart_error_choice_unavailable,
  COUNTRY_NOT_SHIPPED: m.cart_error_country_not_shipped,
  DISCOUNT_ALREADY_USED: m.cart_error_discount_already_used,
  DISCOUNT_ATTEMPTS_EXCEEDED: m.cart_error_discount_attempts_exceeded,
  DISCOUNT_CODE_NOT_FOUND: m.cart_error_discount_not_found,
  DISCOUNT_EXHAUSTED: m.cart_error_discount_exhausted,
  DISCOUNT_HELD: m.cart_error_discount_held,
  DISCOUNT_NOT_APPLICABLE: m.cart_error_discount_not_applicable,
  DISCOUNT_NOT_IN_STORE: m.cart_error_discount_not_in_store,
  INSUFFICIENT_STOCK: m.cart_error_insufficient_stock,
  PATCH_REJECTED: m.cart_error_patch_rejected,
  PAYMENTS_NOT_READY: m.cart_error_payments_not_ready,
  ORDER_AMOUNT_TOO_LARGE: m.cart_error_order_amount_too_large,
  ORDER_AMOUNT_TOO_SMALL: m.cart_error_order_amount_too_small,
  ORDER_NOT_REPLACEABLE: m.cart_error_order_not_replaceable,
  PICKUP_NOT_OFFERED: m.cart_error_pickup_not_offered,
  PICKUP_VAT_NOT_COMPUTED: m.cart_error_pickup_vat,
  PRICE_CHANGED: m.cart_error_price_changed,
  QUANTITY_TOO_LARGE: m.cart_error_quantity_too_large,
  RELAY_LIMIT_REACHED: m.cart_error_relay_limit,
  RELAY_NOT_OFFERED: m.cart_error_relay_not_offered,
  RELAY_POINT_GONE: m.cart_error_relay_point_gone,
  RELAY_UNAVAILABLE: m.cart_error_relay_unavailable,
  SHIPPING_VAT_NOT_COMPUTED: m.cart_error_shipping_vat,
  STORE_NOT_READY: m.cart_error_store_not_ready,
  STRIPE_UNAVAILABLE: m.cart_error_stripe_unavailable,
  TERMS_CHANGED: m.checkout_terms_changed,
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
