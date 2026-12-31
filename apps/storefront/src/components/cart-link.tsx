import { useCart } from "@rechop/sdk/react";
import { Link } from "@teyik0/furin/link";

import { countOf } from "../lib/cart";
import { m } from "../paraglide/messages";
import { useShopper } from "./shopper";

export function CartLink({ className }: { className: string }) {
  const { rechop } = useShopper();
  const count = countOf(useCart(rechop).items);
  return (
    <Link className={className} to="/cart">
      {m.common_nav_cart()}
      {count ? <span className="tabular-nums"> ({count})</span> : null}
    </Link>
  );
}
