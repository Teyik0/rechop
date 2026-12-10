import type { languageCode } from "@spice-world/server/modules/locales/model";
import type { publicProductResult } from "@spice-world/server/modules/products/model";
import { Link } from "@teyik0/furin/link";
import { useActionState, useState } from "react";

import { api } from "../lib/api";
import {
  CART_CHANGE,
  cartError,
  codeOf,
  guestItems,
  saveGuestItems,
  stockError,
  withGuestCart,
  withQuantity,
} from "../lib/cart";
import { solid, textLink } from "../lib/styles";
import { m } from "../paraglide/messages";
import { Quantity } from "./quantity";

type Outcome = { added: number } | { error: string } | undefined;

type Held = readonly {
  variantId: string;
  quantity: number;
  selections?: readonly unknown[];
  giftOf?: string | null;
}[];

type Refusal = { error: string; room?: number } | undefined;

const heldOf = (items: Held, variantId: string) =>
  items.find(
    (item) =>
      item.variantId === variantId && !(item.selections?.length || item.giftOf),
  )?.quantity ?? 0;

const tooMany = (available: number, held: number): Refusal => ({
  error: stockError(available, held),
  room: available > held ? available - held : undefined,
});

async function addToAccount(
  variantId: string,
  quantity: number,
  locale: languageCode,
): Promise<Refusal> {
  const { error } = await api.account.cart.patch(
    { items: { add: [{ variantId, quantity }] } },
    { query: { locale } },
  );
  if (!error) {
    window.dispatchEvent(new Event(CART_CHANGE));
    return;
  }
  const body: unknown = error.value;
  if (typeof body === "object" && body !== null && "available" in body) {
    const { data: cart } = await api.account.cart.get({ query: { locale } });
    return tooMany(
      Number(body.available),
      heldOf(cart?.lines ?? [], variantId),
    );
  }
  return { error: cartError(codeOf(body)) };
}

async function addAsGuest(
  variantId: string,
  quantity: number,
  locale: languageCode,
): Promise<Refusal> {
  const guest = await guestItems();
  if (!guest) {
    return { error: cartError() };
  }
  const held = heldOf(guest, variantId);
  const items = withQuantity(guest, { variantId, quantity }, held + quantity);
  const { data, error } = await api.cart.quote.post(
    { items },
    { query: { locale } },
  );
  if (error) {
    return { error: cartError() };
  }
  const line = data.lines.find(
    (item) =>
      item.variantId === variantId && !(item.selections.length || item.giftOf),
  );
  if (line?.issue === "INSUFFICIENT_STOCK") {
    return tooMany(line.available ?? 0, held);
  }
  if (line?.issue === "BUNDLE_ONLY") {
    return { error: cartError("VARIANT_BUNDLE_ONLY") };
  }
  if (line?.issue === "CHOICE_INCOMPLETE") {
    return { error: cartError("CHOICE_INCOMPLETE") };
  }
  if (!line || line.issue) {
    return { error: cartError("VARIANT_NOT_AVAILABLE") };
  }
  if (!saveGuestItems(items)) {
    return { error: cartError() };
  }
}

export function AddToCart({
  locale,
  name,
  variant,
}: {
  locale: languageCode;
  name: string;
  variant?: publicProductResult["variants"][number];
}) {
  const [quantity, setQuantity] = useState(1);
  const out = variant?.stockState === "out";

  const [outcome, add, pending] = useActionState<Outcome>(async () => {
    if (!variant) {
      return;
    }
    const { data: cart, error } = await api.account.cart.get({
      query: { locale },
    });
    if (error && error.status !== 401) {
      return { error: cartError() };
    }
    const refusal = cart
      ? await addToAccount(variant.id, quantity, locale)
      : await withGuestCart(() => addAsGuest(variant.id, quantity, locale));
    if (refusal?.room) {
      setQuantity(refusal.room);
    }
    return refusal ? { error: refusal.error } : { added: quantity };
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
          {(pending && m.catalog_adding()) ||
            (out ? m.catalog_sold_out() : m.catalog_add_to_cart())}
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
      {m.catalog_added({ count: outcome.added })}{" "}
      <Link className={textLink} to="/cart">
        {m.catalog_view_cart()}
      </Link>
    </>
  );
}
