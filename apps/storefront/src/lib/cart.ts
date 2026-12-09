import type { itemsBody } from "@spice-world/server/modules/carts/model";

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

const ERRORS: Record<string, string> = {
  ADDRESS_NOT_FOUND:
    "Cette adresse est introuvable. Vérifiez le numéro, la rue, le code postal et la ville.",
  CART_EMPTY: "Votre panier est vide.",
  CART_FULL: "Votre panier contient déjà 100 articles différents.",
  DISCOUNT_ALREADY_USED: "Vous avez déjà utilisé ce code.",
  DISCOUNT_ATTEMPTS_EXCEEDED: "Trop d’essais. Réessayez dans quelques minutes.",
  DISCOUNT_CODE_NOT_FOUND: "Ce code n’existe pas.",
  DISCOUNT_EXHAUSTED: "Ce code n’est plus disponible.",
  DISCOUNT_HELD: "Ce code est réservé par une commande en cours de paiement.",
  DISCOUNT_NOT_APPLICABLE: "Ce code ne s’applique pas à ce panier.",
  INSUFFICIENT_STOCK: "Stock insuffisant pour cette quantité.",
  ORDER_AMOUNT_TOO_LARGE:
    "Ce panier dépasse le montant maximal d’une commande.",
  PRICE_CHANGED: "Un prix vient de changer. Vérifiez votre panier.",
  QUANTITY_TOO_LARGE: "Une ligne ne peut pas dépasser 10 000 articles.",
  STRIPE_UNAVAILABLE: "Le paiement est momentanément indisponible. Réessayez.",
  VARIANT_BUNDLE_ONLY: "Cet article se vend uniquement en coffret.",
  VARIANT_NOT_AVAILABLE: "Cet article n’est plus disponible.",
};

export const stockError = (available: number, held: number) => {
  if (available <= held) {
    return held
      ? "Votre panier contient déjà tout le stock disponible."
      : "Le stock restant ne permet pas d’en ajouter.";
  }
  return held
    ? `Il n’en reste que ${available}, dont ${held} déjà dans votre panier.`
    : `Il n’en reste que ${available}.`;
};

export const codeOf = (body: unknown) =>
  typeof body === "object" &&
  body !== null &&
  "code" in body &&
  typeof body.code === "string"
    ? body.code
    : undefined;

export const cartError = (code?: string) =>
  (code && ERRORS[code]) || "Le panier est indisponible. Réessayez.";
