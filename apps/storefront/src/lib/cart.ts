import type { CartItem } from "@rechop/sdk";

export const CART_CHANGE = "panier";

export const withGuestCart = <T>(
  storeId: string,
  run: () => Promise<T>,
): Promise<T> =>
  "locks" in navigator
    ? navigator.locks.request(`rechop:${storeId}:cart`, run)
    : run();

interface Chosen {
  optionId: string;
  quantity: number;
  variantId?: string | null;
}

export const itemOf = ({
  variantId,
  quantity,
  selections = [],
}: {
  quantity: number;
  selections?: readonly Chosen[];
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

export const countOf = (
  items: readonly { giftOf?: string | null; quantity: number }[],
) =>
  items.reduce(
    (sum, { giftOf, quantity }) => (giftOf ? sum : sum + quantity),
    0,
  );

export const codeOf = (body: unknown) =>
  typeof body === "object" &&
  body !== null &&
  "code" in body &&
  typeof body.code === "string"
    ? body.code
    : undefined;
