import type * as OrderModel from "@rechop/server/modules/orders/model";

import { m } from "../../../../../paraglide/messages";

export function ParcelItem({ item }: { item: OrderModel.parcelItem }) {
  return (
    <span className="flex items-baseline gap-2">
      <span className="min-w-8 shrink-0 text-right font-medium tabular-nums">
        {item.quantity === null ? m.orders_part() : `${item.quantity} ×`}
      </span>
      <span className="min-w-0">
        {item.productName}
        {item.variantName ? (
          <span className="text-muted-foreground"> · {item.variantName}</span>
        ) : null}
        {item.variantSku ? (
          <span className="text-muted-foreground ml-2 font-mono text-[11px]">
            {item.variantSku}
          </span>
        ) : null}
      </span>
    </span>
  );
}
