import { useCart } from "@rechop/sdk/react";
import { Link } from "@teyik0/furin/link";

import { rechopOf } from "../lib/api";
import { countOf } from "../lib/cart";
import { m } from "../paraglide/messages";

export function CartLink({
  className,
  storeId,
}: {
  className: string;
  storeId: string;
}) {
  const count = countOf(useCart(rechopOf(storeId)).items);
  return (
    <Link className={className} to="/cart">
      {m.common_nav_cart()}
      {count ? <span className="tabular-nums"> ({count})</span> : null}
    </Link>
  );
}
