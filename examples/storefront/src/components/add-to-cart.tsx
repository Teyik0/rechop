import { Link } from "@tanstack/react-router";
import { useState } from "react";

import { addItem } from "../lib/cart";
import type { CartItem } from "../lib/rechop";
import { useShop } from "../lib/shop";
import { Quantity } from "./quantity";

export function AddToCart({
  blocked,
  item,
}: {
  blocked?: string;
  item: Omit<CartItem, "quantity"> | undefined;
}) {
  const { prefix, texts } = useShop();
  const [quantity, setQuantity] = useState(1);
  const [added, setAdded] = useState(false);
  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-center gap-3">
        <Quantity
          label={texts.quantity}
          max={100}
          onChange={(value) => {
            setQuantity(value);
            setAdded(false);
          }}
          value={quantity}
        />
        <button
          className="button flex-1"
          disabled={!item || Boolean(blocked)}
          onClick={() => {
            if (item) {
              setAdded(addItem({ ...item, quantity }));
            }
          }}
          type="button"
        >
          {texts.addToCart}
        </button>
      </div>
      <p aria-live="polite" className="min-h-6 text-sm">
        {blocked ? <span className="text-mute">{blocked}</span> : null}
        {added && !blocked ? (
          <>
            <span className="text-ok font-semibold">{texts.added}</span> ·{" "}
            <Link
              className="link"
              params={{ locale: prefix }}
              to="/{-$locale}/cart"
            >
              {texts.viewCart}
            </Link>
          </>
        ) : null}
      </p>
    </div>
  );
}
