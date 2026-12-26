import type { stockState } from "@rechop/server/modules/inventories/model";

import type { ShippingOffer } from "../../../../lib/shipping";
import { shippingPromise } from "../../../../lib/shipping";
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
  perishable,
  shipping,
}: {
  perishable: boolean;
  shipping: ShippingOffer;
}) {
  const returns = perishable
    ? m.catalog_reassurance_returns_perishable
    : m.catalog_reassurance_returns_detail;
  return (
    <ul className="text-mute grid gap-1.5 text-[13px]">
      {[
        shippingPromise(shipping) ?? [],
        { title: m.catalog_reassurance_returns(), detail: returns() },
        {
          title: m.catalog_reassurance_packed(),
          detail: m.catalog_reassurance_packed_detail(),
        },
      ]
        .flat()
        .map(({ title, detail }) => (
          <li
            className="border-line flex justify-between gap-3 border-b pb-1.5"
            key={title}
          >
            <span>{title}</span>
            <span>{detail}</span>
          </li>
        ))}
    </ul>
  );
}
