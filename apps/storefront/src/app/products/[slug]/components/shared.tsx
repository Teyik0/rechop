import type { stockState } from "@rechop/server/modules/inventories/model";
import type { hostResult } from "@rechop/server/modules/stores/model";

import { freeShippingAbove } from "../../../../lib/format";
import { m } from "../../../../paraglide/messages";

export const columns =
  "grid grid-cols-[minmax(0,1fr)] md:grid-cols-[minmax(0,7fr)_minmax(0,5fr)] md:gap-14";

export const crumb =
  "underline decoration-line underline-offset-4 hover:decoration-current";

const STOCK = {
  in: [m.catalog_stock_in, "before:bg-leaf"],
  low: [m.catalog_stock_low, "before:bg-ochre"],
  out: [m.catalog_sold_out, "before:bg-ember"],
} as const;

const REASSURANCE = [
  [m.catalog_reassurance_shipping, m.catalog_reassurance_shipping_detail],
  [m.catalog_reassurance_returns, m.catalog_reassurance_returns_detail],
  [m.catalog_reassurance_packed, m.catalog_reassurance_packed_detail],
] as const;

export function StockLine({ state }: { state: stockState }) {
  return (
    <p
      className={`text-label flex items-center gap-2 uppercase before:size-[7px] before:rounded-full ${STOCK[state][1]}`}
    >
      {STOCK[state][0]()}
    </p>
  );
}

export function Reassurance({
  currency,
}: {
  currency: hostResult["currency"];
}) {
  return (
    <ul className="text-mute grid gap-1.5 text-[13px]">
      {REASSURANCE.map(([title, detail]) => {
        const label = title();
        return (
          <li
            className="border-line flex justify-between gap-3 border-b pb-1.5"
            key={label}
          >
            <span>{label}</span>
            <span>{detail({ amount: freeShippingAbove(currency) })}</span>
          </li>
        );
      })}
    </ul>
  );
}
