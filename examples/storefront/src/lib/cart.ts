import { useSyncExternalStore } from "react";

import type { CartItem, QuoteBody } from "./rechop";
import { STORE_ID } from "./rechop";

const KEY = `rechop:${STORE_ID}:cart`;
const CHANGE = "rechop:cart";
const EMPTY: QuoteBody = { items: [] };

let lastText: string | null = null;
let lastCart: QuoteBody = EMPTY;

const isCart = (value: unknown): value is QuoteBody =>
  typeof value === "object" &&
  value !== null &&
  Array.isArray((value as QuoteBody).items);

export const readCart = (): QuoteBody => {
  let text: string | null = null;
  try {
    text = localStorage.getItem(KEY);
  } catch {
    return EMPTY;
  }
  if (text === lastText) {
    return lastCart;
  }
  lastText = text;
  try {
    const parsed: unknown = text ? JSON.parse(text) : EMPTY;
    lastCart = isCart(parsed) ? parsed : EMPTY;
  } catch {
    lastCart = EMPTY;
  }
  return lastCart;
};

export const writeCart = (change: (cart: QuoteBody) => QuoteBody) => {
  const next = change(readCart());
  try {
    localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    return false;
  }
  window.dispatchEvent(new Event(CHANGE));
  return true;
};

const subscribe = (onChange: () => void) => {
  window.addEventListener(CHANGE, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHANGE, onChange);
    window.removeEventListener("storage", onChange);
  };
};

export const useCart = () =>
  useSyncExternalStore(subscribe, readCart, () => EMPTY);

export const itemKey = ({ variantId, selections = [] }: CartItem) =>
  [
    variantId,
    ...selections
      .map(
        ({ optionId, quantity, variantId: picked }) =>
          `${optionId}:${picked ?? "-"}:${quantity}`,
      )
      .toSorted(),
  ].join(",");

export const sameItem = (one: CartItem, other: CartItem) =>
  itemKey(one) === itemKey(other);

const MAX_LINES = 100;
const MAX_QUANTITY = 10_000;

export const addItem = (item: CartItem): "added" | "full" | "unsaved" => {
  const saved = readCart();
  const kept = saved.items.find((line) => sameItem(line, item));
  if (
    (kept?.quantity ?? 0) + item.quantity > MAX_QUANTITY ||
    (!kept && saved.items.length >= MAX_LINES)
  ) {
    return "full";
  }
  const written = writeCart((cart) => {
    const held = cart.items.find((line) => sameItem(line, item));
    return {
      ...cart,
      items: held
        ? cart.items.map((line) =>
            line === held
              ? { ...line, quantity: line.quantity + item.quantity }
              : line,
          )
        : [...cart.items, item],
    };
  });
  return written ? "added" : "unsaved";
};

const lineOf = (items: CartItem[], item: CartItem) => {
  const same = items.find((line) => sameItem(line, item));
  if (same) {
    return same;
  }
  const ofVariant = items.filter(
    ({ variantId }) => variantId === item.variantId,
  );
  return ofVariant.length === 1 ? ofVariant[0] : undefined;
};

export const setQuantity = (item: CartItem, quantity: number) =>
  writeCart((cart) => {
    const line = lineOf(cart.items, item);
    return {
      ...cart,
      items:
        quantity > 0
          ? cart.items.map((one) => (one === line ? { ...one, quantity } : one))
          : cart.items.filter((one) => one !== line),
    };
  });

export const emptyCart = () =>
  writeCart(({ replaces }) => ({ items: [], ...(replaces && { replaces }) }));

export const setCode = (discountCode: string | undefined) =>
  writeCart(({ discountCode: _, ...cart }) =>
    discountCode ? { ...cart, discountCode } : cart,
  );

export const rememberOrder = (orderId: string | undefined) =>
  writeCart(({ replaces: _, ...cart }) =>
    orderId ? { ...cart, replaces: orderId } : cart,
  );

export const closeOrder = (orderId: string) =>
  writeCart((cart) => (cart.replaces === orderId ? EMPTY : cart));

export const countOf = (items: readonly { quantity: number }[]) =>
  items.reduce((sum, { quantity }) => sum + quantity, 0);
