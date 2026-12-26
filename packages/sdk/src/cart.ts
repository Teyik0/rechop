import type { Answer, Body, Client, Data, Query } from "./client";

export type CartContent = Body<"quote">;
export type CartItem = CartContent["items"][number];
export type Quote = Data<"quote">;
export type Settled = Data<"settle">;
export type Added = "added" | "full" | "unsaved";
export type Priced = Answer<"quote"> & { removed: boolean };

export interface Cart {
  add: (item: CartItem) => Added;
  clear: () => boolean;
  close: (order: Pick<Settled, "orderId" | "status">) => boolean;
  count: () => number;
  get: () => CartContent;
  quote: (query: Query<"quote">) => Promise<Priced>;
  setCode: (discountCode: string | undefined) => boolean;
  setQuantity: (item: CartItem, quantity: number) => boolean;
  setReplaces: (orderId: string | undefined) => boolean;
  subscribe: (listener: () => void) => () => void;
}

export const MAX_LINES = 100;
export const MAX_QUANTITY = 10_000;
export const EMPTY_CART: CartContent = Object.freeze({ items: [] });

const isCart = (value: unknown): value is CartContent =>
  typeof value === "object" &&
  value !== null &&
  Array.isArray((value as CartContent).items);

export const inBrowser = (): boolean =>
  typeof window !== "undefined" && typeof document !== "undefined";

const storageOf = () => {
  try {
    return inBrowser() ? window.localStorage : undefined;
  } catch {
    return null;
  }
};

export const itemKey = ({ variantId, selections = [] }: CartItem): string =>
  [
    variantId,
    ...selections
      .map(
        ({ optionId, quantity, variantId: picked }) =>
          `${optionId}:${picked ?? "-"}:${quantity}`,
      )
      .toSorted(),
  ].join(",");

export const sameItem = (one: CartItem, other: CartItem): boolean =>
  itemKey(one) === itemKey(other);

const lineOf = (items: readonly CartItem[], item: CartItem) => {
  const same = items.find((line) => sameItem(line, item));
  if (same) {
    return same;
  }
  const ofVariant = items.filter(
    ({ variantId }) => variantId === item.variantId,
  );
  return ofVariant.length === 1 ? ofVariant[0] : undefined;
};

const unsoldOf = (asked: CartContent, quote: Quote) => {
  const sold = new Set(quote.lines.map(({ variantId }) => variantId));
  return new Set(
    asked.items
      .map(({ variantId }) => variantId)
      .filter((variantId) => !sold.has(variantId)),
  );
};

export const createCart = (client: Client): Cart => {
  const key = `rechop:${client.storeId}:cart`;
  const changed = `rechop:cart:${client.storeId}`;
  let lastText: string | null = null;
  let lastCart: CartContent = EMPTY_CART;

  const get = (): CartContent => {
    let text: string | null;
    try {
      text = storageOf()?.getItem(key) ?? null;
    } catch {
      return EMPTY_CART;
    }
    if (text === lastText) {
      return lastCart;
    }
    lastText = text;
    try {
      const parsed: unknown = text ? JSON.parse(text) : EMPTY_CART;
      lastCart = isCart(parsed) ? parsed : EMPTY_CART;
    } catch {
      lastCart = EMPTY_CART;
    }
    return lastCart;
  };

  const write = (change: (cart: CartContent) => CartContent) => {
    const storage = storageOf();
    if (!storage) {
      return false;
    }
    try {
      storage.setItem(key, JSON.stringify(change(get())));
    } catch {
      return false;
    }
    window.dispatchEvent(new Event(changed));
    return true;
  };

  const subscribe = (listener: () => void) => {
    if (!inBrowser()) {
      return () => undefined;
    }
    const fromOtherTab = (event: StorageEvent) => {
      if (event.key === key || event.key === null) {
        listener();
      }
    };
    window.addEventListener(changed, listener);
    window.addEventListener("storage", fromOtherTab);
    return () => {
      window.removeEventListener(changed, listener);
      window.removeEventListener("storage", fromOtherTab);
    };
  };

  const add = (item: CartItem): Added => {
    const held = get().items.find((line) => sameItem(line, item));
    if (
      (held?.quantity ?? 0) + item.quantity > MAX_QUANTITY ||
      (!held && get().items.length >= MAX_LINES)
    ) {
      return "full";
    }
    const written = write((cart) => {
      const kept = cart.items.find((line) => sameItem(line, item));
      return {
        ...cart,
        items: kept
          ? cart.items.map((line) =>
              line === kept
                ? { ...line, quantity: line.quantity + item.quantity }
                : line,
            )
          : [...cart.items, item],
      };
    });
    return written ? "added" : "unsaved";
  };

  const setQuantity = (item: CartItem, quantity: number) =>
    write((cart) => {
      const line = lineOf(cart.items, item);
      return {
        ...cart,
        items:
          quantity > 0
            ? cart.items.map((one) =>
                one === line
                  ? { ...one, quantity: Math.min(quantity, MAX_QUANTITY) }
                  : one,
              )
            : cart.items.filter((one) => one !== line),
      };
    });

  const setCode = (discountCode: string | undefined) =>
    write(({ discountCode: _, ...cart }) =>
      discountCode ? { ...cart, discountCode } : cart,
    );

  const setReplaces = (orderId: string | undefined) =>
    write(({ replaces: _, ...cart }) =>
      orderId ? { ...cart, replaces: orderId } : cart,
    );

  const clear = () =>
    write(({ replaces }) => ({ items: [], ...(replaces && { replaces }) }));

  const close = ({ orderId, status }: Pick<Settled, "orderId" | "status">) =>
    status === "PAID" && get().replaces === orderId && write(() => EMPTY_CART);

  const quote = async (query: Query<"quote">): Promise<Priced> => {
    const asked = get();
    const answer = await client.quote(asked, query);
    if (!answer.data) {
      return { ...answer, removed: false };
    }
    const unsold = unsoldOf(asked, answer.data);
    if (unsold.size) {
      write((saved) => ({
        ...saved,
        items: saved.items.filter(({ variantId }) => !unsold.has(variantId)),
      }));
    }
    return { ...answer, removed: unsold.size > 0 };
  };

  return {
    get,
    subscribe,
    count: () => get().items.reduce((sum, { quantity }) => sum + quantity, 0),
    add,
    setQuantity,
    setCode,
    setReplaces,
    clear,
    close,
    quote,
  };
};
