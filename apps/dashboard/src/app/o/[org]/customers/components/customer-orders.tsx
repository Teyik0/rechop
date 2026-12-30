import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rechop/ui/components/table";
import { useInfiniteQuery } from "@teyik0/furin/client";

import { Link } from "../../../../../components/link";
import { LoadMore } from "../../../../../components/load-more";
import { ROW_LINK } from "../../../../../components/row-link";
import { api } from "../../../../../lib/api";
import {
  formatCount,
  formatDate,
  formatPrice,
  plural,
} from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import {
  OrderBadges,
  ShippingState,
} from "../../orders/components/order-status";
import { PAID_STATUSES, UNPAID_STATUSES } from "../../orders/constants";

export const ORDERS_PAGE_SIZE = 10;

export function CustomerOrders({
  total,
  unpaid,
  customerId,
}: {
  total: number;
  unpaid: number;
  customerId: string;
}) {
  const infinite = useInfiniteQuery(
    (index) =>
      api.orders.get.live({
        query: {
          customerId,
          status: PAID_STATUSES,
          skip: index * ORDERS_PAGE_SIZE,
          take: ORDERS_PAGE_SIZE,
        },
      }),
    { next: (last) => last.length === ORDERS_PAGE_SIZE },
  );
  const orders = infinite.pages.flat();

  return (
    <section className="flex flex-col gap-3">
      <div className="bg-card overflow-hidden rounded-xl border">
        <h2 className="flex items-center gap-2 border-b px-4 py-3 text-sm font-semibold">
          {m.common_nav_orders()}
          <span className="text-muted-foreground text-xs font-normal tabular-nums">
            {formatCount(total)}
          </span>
          {unpaid ? (
            <Link
              className="text-muted-foreground hover:text-foreground ml-auto text-xs font-normal underline-offset-2 hover:underline"
              search={{ customerId, status: UNPAID_STATUSES }}
              to="/orders"
            >
              {m.customers_unpaid(plural(unpaid))}
            </Link>
          ) : null}
        </h2>
        {orders.length === 0 && !infinite.error ? (
          <p className="text-muted-foreground px-4 py-10 text-center text-sm">
            {m.customers_no_orders()}
          </p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow className="hover:bg-transparent">
                <TableHead className="pl-4">
                  {m.orders_column_order()}
                </TableHead>
                <TableHead>{m.customers_date()}</TableHead>
                <TableHead>{m.orders_payment()}</TableHead>
                <TableHead>{m.orders_column_shipping()}</TableHead>
                <TableHead className="text-right">{m.orders_items()}</TableHead>
                <TableHead className="pr-4 text-right">
                  {m.common_total()}
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {orders.map((order) => (
                <TableRow
                  className="hover:bg-primary/5 has-[a:focus-visible]:bg-primary/5 relative"
                  key={order.id}
                >
                  <TableCell className="pl-4">
                    <Link
                      className={`font-mono text-xs font-semibold tabular-nums ${ROW_LINK}`}
                      params={{ id: order.id }}
                      to="/orders/:id"
                    >
                      #{order.number}
                    </Link>
                  </TableCell>
                  <TableCell className="text-muted-foreground tabular-nums">
                    <time
                      dateTime={new Date(order.createdAt).toISOString()}
                      suppressHydrationWarning
                    >
                      {formatDate(order.createdAt)}
                    </time>
                  </TableCell>
                  <TableCell>
                    <OrderBadges order={order} />
                  </TableCell>
                  <TableCell>
                    <ShippingState {...order} />
                  </TableCell>
                  <TableCell className="text-right tabular-nums">
                    {formatCount(
                      order.items.reduce(
                        (sum, { quantity }) => sum + quantity,
                        0,
                      ),
                    )}
                  </TableCell>
                  <TableCell className="pr-4 text-right font-medium tabular-nums">
                    {formatPrice(order.totalAmount, order.currency)}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </div>
      {orders.length || infinite.error ? (
        <LoadMore {...infinite} loaded={orders.length} total={total} />
      ) : null}
    </section>
  );
}
