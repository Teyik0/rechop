import type { publicProductResult } from "@spice-world/server/modules/products/model";
import { useActionState, useState } from "react";

import { api } from "../lib/api";
import {
  CART_CHANGE,
  cartError,
  guestItems,
  saveGuestItems,
  withQuantity,
} from "../lib/cart";
import { solid, textLink } from "../lib/styles";
import { Quantity } from "./quantity";

type Outcome = { added: number } | { error: string } | undefined;

type Held = readonly { variantId: string; quantity: number }[];

const heldOf = (items: Held, variantId: string) =>
  items.find((item) => item.variantId === variantId)?.quantity ?? 0;

async function addToAccount(lines: Held, variantId: string, quantity: number) {
  const { error } = await api.account.cart.patch({
    items: {
      set: [{ variantId, quantity: heldOf(lines, variantId) + quantity }],
    },
  });
  if (error) {
    return cartError("code" in error.value ? error.value.code : undefined);
  }
  window.dispatchEvent(new Event(CART_CHANGE));
}

async function addAsGuest(variantId: string, quantity: number) {
  const guest = guestItems();
  const items = withQuantity(
    guest,
    variantId,
    heldOf(guest, variantId) + quantity,
  );
  const { data, error } = await api.cart.quote.post({ items });
  if (error) {
    return cartError();
  }
  const issue = data.lines.find((line) => line.variantId === variantId)?.issue;
  if (issue !== null) {
    return cartError(
      issue === "INSUFFICIENT_STOCK" ? issue : "VARIANT_NOT_AVAILABLE",
    );
  }
  if (!saveGuestItems(items)) {
    return cartError();
  }
}

export function AddToCart({
  name,
  variant,
}: {
  name: string;
  variant?: publicProductResult["variants"][number];
}) {
  const [quantity, setQuantity] = useState(1);
  const out = variant?.stockState === "out";

  const [outcome, add, pending] = useActionState<Outcome>(async () => {
    if (!variant) {
      return;
    }
    const { data: cart, error } = await api.account.cart.get();
    if (error && error.status !== 401) {
      return { error: cartError() };
    }
    const refusal = cart
      ? await addToAccount(cart.lines, variant.id, quantity)
      : await addAsGuest(variant.id, quantity);
    return refusal ? { error: refusal } : { added: quantity };
  }, undefined);

  return (
    <form action={add} className="grid gap-3">
      <div className="flex gap-3">
        <Quantity
          disabled={!variant || out || pending}
          label={name}
          onChange={setQuantity}
          value={quantity}
        />
        <button
          className={`${solid} flex-1 disabled:cursor-not-allowed`}
          disabled={!variant || out || pending}
          type="submit"
        >
          {(pending && "Ajout…") || (out ? "Épuisé" : "Ajouter au panier")}
        </button>
      </div>
      <p aria-live="polite" className="text-[13px] empty:hidden">
        {pending ? null : <Status outcome={outcome} />}
      </p>
    </form>
  );
}

function Status({ outcome }: { outcome: Outcome }) {
  if (!outcome) {
    return null;
  }
  if ("error" in outcome) {
    return (
      <span className="text-ember" role="alert">
        {outcome.error}
      </span>
    );
  }
  return (
    <>
      {outcome.added > 1
        ? `${outcome.added} articles ajoutés au panier. `
        : "Ajouté au panier. "}
      <a className={textLink} href="/panier">
        Voir le panier
      </a>
    </>
  );
}
