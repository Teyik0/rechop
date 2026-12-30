import type * as OrderModel from "@rechop/server/modules/orders/model";
import { TableCell, TableRow } from "@rechop/ui/components/table";
import type { ReactNode } from "react";

import { Link } from "../../../../../components/link";
import { ROW_LINK } from "../../../../../components/row-link";
import {
  customerName,
  formatAgo,
  formatPrice,
} from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import { keptOf } from "./order-status";

export function OrderRow({
  children,
  order,
}: {
  children: ReactNode;
  order: OrderModel.orderResult;
}) {
  return (
    <TableRow className="hover:bg-primary/5 has-[a:focus-visible]:bg-primary/5 relative">
      <TableCell className="py-3 pl-4">
        <Link
          className={`font-mono font-semibold tabular-nums ${ROW_LINK}`}
          params={{ id: order.id }}
          to="/orders/:id"
        >
          #{order.number}
        </Link>
        <time
          className="text-muted-foreground block text-xs"
          dateTime={new Date(order.createdAt).toISOString()}
          suppressHydrationWarning
        >
          {formatAgo(order.createdAt)}
        </time>
      </TableCell>
      <TableCell className="max-w-0 min-w-40">
        <span className="block truncate">{customerName(order.customer)}</span>
        {order.customer.name ? (
          <span className="text-muted-foreground block truncate text-xs">
            {order.customer.email}
          </span>
        ) : null}
      </TableCell>
      {children}
      <TableCell
        className={`pr-4 text-right font-medium tabular-nums ${order.status === "REFUNDED" || order.status === "CANCELLED" ? "text-muted-foreground line-through" : ""}`}
      >
        {formatPrice(order.totalAmount, order.currency)}
        {order.status === "PAID" && keptOf(order) < order.totalAmount ? (
          <span className="text-muted-foreground block text-xs font-normal">
            {m.orders_kept({
              amount: formatPrice(keptOf(order), order.currency),
            })}
          </span>
        ) : null}
      </TableCell>
    </TableRow>
  );
}
