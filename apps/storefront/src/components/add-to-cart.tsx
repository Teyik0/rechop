import type { languageCode } from "@rechop/server/modules/locales/model";
import type { publicProductResult } from "@rechop/server/modules/products/model";
import type { hostResult } from "@rechop/server/modules/stores/model";
import { Link } from "@teyik0/furin/link";
import { useActionState, useState } from "react";

import { api } from "../lib/api";
import type { CartItems } from "../lib/cart";
import {
  CART_CHANGE,
  cartError,
  codeOf,
  guestCart,
  itemKey,
  itemOf,
  saveGuestItems,
  stockError,
  withGuestCart,
  withQuantity,
} from "../lib/cart";
import { formatPrice } from "../lib/format";
import { solid, textLink } from "../lib/styles";
import { m } from "../paraglide/messages";
import { Quantity } from "./quantity";

type Outcome = { added: number } | { error: string } | undefined;

interface Chosen {
  optionId: string;
  quantity: number;
  variantId?: string;
}

type Held = readonly {
  variantId: string;
  quantity: number;
  selections?: readonly {
    optionId: string;
    quantity: number;
    variantId?: string | null;
  }[];
  giftOf?: string | null;
}[];

type Refusal = { error: string; room?: number } | undefined;

const ISSUE_CODES = {
  CHOICE_INCOMPLETE: "CHOICE_INCOMPLETE",
  CHOICE_UNAVAILABLE: "CHOICE_UNAVAILABLE",
  UNAVAILABLE: "VARIANT_NOT_AVAILABLE",
} as const;

const heldOf = (items: Held, item: CartItems[number]) =>
  items.find((held) => !held.giftOf && itemKey(held) === itemKey(item))
    ?.quantity ?? 0;

const tooMany = (available: number, held: number): Refusal => ({
  error: stockError(available, held),
  room: available > held ? available - held : undefined,
});

async function addToAccount(
  item: CartItems[number],
  locale: languageCode,
  storeId: string,
): Promise<Refusal> {
  const { cart } = api.stores({ storeId });
  const { error } = await cart.patch(
    { items: { add: [item] } },
    { query: { locale } },
  );
  if (!error) {
    window.dispatchEvent(new Event(CART_CHANGE));
    return;
  }
  const body: unknown = error.value;
  if (typeof body === "object" && body !== null && "available" in body) {
    const { data } = await cart.get({ query: { locale } });
    return tooMany(Number(body.available), heldOf(data?.lines ?? [], item));
  }
  return { error: cartError(codeOf(body)) };
}

async function addAsGuest(
  item: CartItems[number],
  locale: languageCode,
  storeId: string,
): Promise<Refusal> {
  const kept = await guestCart();
  if (!kept) {
    return { error: cartError() };
  }
  const { items: guest, replaces } = kept;
  const held = heldOf(guest, item);
  const items = withQuantity(guest, item, held + item.quantity);
  const { cart } = api.stores({ storeId });
  const [{ data, error }, before] = await Promise.all([
    cart.quote.post({ items, replaces }, { query: { locale } }),
    guest.length
      ? cart.quote.post({ items: guest, replaces }, { query: { locale } })
      : undefined,
  ]);
  if (error || before?.error) {
    return { error: cartError() };
  }
  const line = data.lines.find(
    (quoted) => !quoted.giftOf && itemKey(quoted) === itemKey(item),
  );
  if (line?.issue === "INSUFFICIENT_STOCK") {
    return tooMany(line.available ?? 0, held);
  }
  if (!line || line.issue) {
    return { error: cartError(ISSUE_CODES[line?.issue ?? "UNAVAILABLE"]) };
  }
  const short = new Set(
    (before?.data.lines ?? []).flatMap((quoted) =>
      quoted.issue ? [itemKey(quoted)] : [],
    ),
  );
  if (
    data.lines.some(
      (quoted) => !quoted.giftOf && quoted.issue && !short.has(itemKey(quoted)),
    )
  ) {
    return { error: cartError("INSUFFICIENT_STOCK") };
  }
  if (!saveGuestItems(items)) {
    return { error: cartError() };
  }
}

export function AddToCart({
  currency,
  locale,
  missing,
  name,
  price,
  selections = [],
  storeId,
  variant,
}: {
  currency: hostResult["currency"];
  locale: languageCode;
  missing?: string;
  name: string;
  price?: number;
  selections?: readonly Chosen[];
  storeId: string;
  variant?: publicProductResult["variants"][number];
}) {
  const [quantity, setQuantity] = useState(1);
  const out = variant?.stockState === "out";
  const blocked = !variant || out || Boolean(missing);

  const [outcome, add, pending] = useActionState<Outcome>(async () => {
    if (!variant) {
      return;
    }
    const { data: cart, error } = await api.stores({ storeId }).cart.get({
      query: { locale },
    });
    if (error && error.status !== 401) {
      return { error: cartError() };
    }
    const item = itemOf({ quantity, selections, variantId: variant.id });
    const refusal = cart
      ? await addToAccount(item, locale, storeId)
      : await withGuestCart(() => addAsGuest(item, locale, storeId));
    if (refusal?.room) {
      setQuantity(refusal.room);
    }
    return refusal ? { error: refusal.error } : { added: quantity };
  }, undefined);

  return (
    <form action={add} className="grid gap-3">
      <div className="flex gap-3">
        <Quantity
          disabled={blocked || pending}
          label={name}
          onChange={setQuantity}
          value={quantity}
        />
        <button
          className={`${solid} flex-1 disabled:cursor-not-allowed`}
          disabled={blocked || pending}
          type="submit"
        >
          {(pending && m.catalog_adding()) ||
            (out && m.catalog_sold_out()) ||
            missing ||
            (price === undefined
              ? m.catalog_add_to_cart()
              : m.catalog_add_to_cart_price({
                  price: formatPrice(price * quantity, currency),
                }))}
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
