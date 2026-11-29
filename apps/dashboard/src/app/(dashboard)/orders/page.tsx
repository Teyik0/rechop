import * as OrderModel from "@spice-world/server/modules/orders/model";
import { Button } from "@spice-world/ui/components/button";
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@spice-world/ui/components/empty";
import { Input } from "@spice-world/ui/components/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@spice-world/ui/components/table";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@spice-world/ui/components/toggle-group";
import { defineRoute } from "@teyik0/furin";
import { Link, useNavigate, useRouter } from "@teyik0/furin/link";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import { SearchIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import { Page } from "../../../components/page";
import { api } from "../../../lib/api";
import {
  formatAgo,
  formatCount,
  formatPrice,
  label,
} from "../../../lib/format";
import {
  isShippable,
  OrderStatusBadge,
  ShippingState,
} from "./components/order-status";

const PAGE_SIZE = 20;
const NUMBER_SIGN = /^#/u;
const toQ = (value: string) =>
  value.trim().replace(NUMBER_SIGN, "") || undefined;
const STATUSES = OrderModel.OrderStatus.anyOf.map(({ const: s }) => s);

const ordersQuery = t.Omit(OrderModel.getQuery, ["limit"], {
  additionalProperties: false,
});
type OrdersQuery = UnwrapSchema<typeof ordersQuery>;

export const route = defineRoute("/(dashboard)/orders/")
  .config({ mode: "ssr", query: ordersQuery })
  .loader(async ({ headers: { cookie }, query }) => {
    const [orders, facets] = await Promise.all([
      api.orders.get({
        query: { ...query, limit: PAGE_SIZE },
        headers: { cookie },
      }),
      api.orders.facets.get({ query: { q: query.q }, headers: { cookie } }),
    ]);
    if (orders.error) {
      throw orders.error;
    }
    if (facets.error) {
      throw facets.error;
    }
    return { orders: orders.data, facets: facets.data };
  })
  .head(() => ({ meta: [{ title: "Orders — Spice World" }] }))
  .page(({ facets, orders, query }) => {
    const counts = new Map(facets.map(({ status, count }) => [status, count]));
    const all = facets.reduce((sum, { count }) => sum + count, 0);
    return (
      <Page title="Orders">
        <header className="flex flex-col gap-1">
          <h1 className="text-2xl font-semibold tracking-tight">Orders</h1>
          <p className="text-muted-foreground text-sm tabular-nums">
            {formatCount(all)} orders{query.q ? ` matching “${query.q}”` : ""}
          </p>
        </header>
        <OrdersToolbar
          counts={[
            ["ALL", all],
            ...STATUSES.map((s) => [s, counts.get(s) ?? 0] as const),
          ]}
          query={query}
        />
        <OrdersTable orders={orders} query={query} />
      </Page>
    );
  });

function useUpdateQuery(query: OrdersQuery) {
  const navigate = useNavigate();
  const latest = useRef(query);
  useEffect(() => {
    latest.current = query;
  });
  return (patch: Partial<OrdersQuery>) => {
    latest.current = { ...latest.current, page: 1, ...patch };
    return navigate({ to: "/orders", search: latest.current, replace: true });
  };
}

function OrdersToolbar({
  counts,
  query,
}: {
  counts: (readonly [string, number])[];
  query: OrdersQuery;
}) {
  const update = useUpdateQuery(query);
  const debounce = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(debounce.current), []);
  const [search, setSearch] = useState(query.q ?? "");
  const [shown, setShown] = useState(query.q);
  if (query.q !== shown) {
    setShown(query.q);
    if (query.q !== toQ(search)) {
      setSearch(query.q ?? "");
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="relative w-full sm:w-72">
        <SearchIcon className="text-muted-foreground pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2" />
        <Input
          aria-label="Search orders"
          autoComplete="off"
          className="bg-card pl-8"
          maxLength={100}
          name="q"
          onChange={(e) => {
            setSearch(e.target.value);
            clearTimeout(debounce.current);
            const q = toQ(e.target.value);
            debounce.current = setTimeout(() => update({ q }), 300);
          }}
          placeholder="Order number, email or name…"
          spellCheck={false}
          type="search"
          value={search}
        />
      </div>
      <ToggleGroup
        aria-label="Status"
        className="bg-muted max-w-full overflow-x-auto p-0.5"
        onValueChange={([value]) => {
          if (value) {
            update({ status: STATUSES.find((s) => s === value) });
          }
        }}
        spacing={0.5}
        value={[query.status ?? "ALL"]}
      >
        {counts.map(([status, count]) => (
          <ToggleGroupItem
            className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 aria-pressed:shadow-xs"
            key={status}
            value={status}
          >
            {label(status)}
            <span className="text-muted-foreground text-xs tabular-nums">
              {formatCount(count)}
            </span>
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

function OrdersTable({
  orders,
  query,
}: {
  orders: UnwrapSchema<typeof OrderModel.listResult>;
  query: OrdersQuery;
}) {
  const update = useUpdateQuery(query);
  const { isNavigating } = useRouter();

  if (orders.items.length === 0) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>No orders found</EmptyTitle>
          <EmptyDescription>{emptyHint(orders.total, query)}</EmptyDescription>
        </EmptyHeader>
        {orders.total > 0 ? (
          <EmptyContent>
            <Button
              onClick={() => update({ page: 1 })}
              size="sm"
              variant="outline"
            >
              Back to the First Page
            </Button>
          </EmptyContent>
        ) : null}
      </Empty>
    );
  }

  const first = (orders.page - 1) * orders.limit + 1;
  const last = first + orders.items.length - 1;
  return (
    <div
      aria-busy={isNavigating}
      className="flex flex-col gap-3 transition-opacity aria-busy:opacity-60"
    >
      <div className="bg-card overflow-hidden rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4">Order</TableHead>
              <TableHead>Customer</TableHead>
              <TableHead className="hidden md:table-cell">Items</TableHead>
              <TableHead>Status</TableHead>
              <TableHead className="hidden sm:table-cell">Shipping</TableHead>
              <TableHead className="pr-4 text-right">Total</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.items.map((order) => (
              <TableRow
                className="hover:bg-primary/5 has-[a:focus-visible]:bg-primary/5 relative"
                key={order.id}
              >
                <TableCell className="py-3 pl-4">
                  <Link
                    className="font-mono font-semibold tabular-nums after:absolute after:inset-0 hover:underline focus-visible:underline focus-visible:outline-none"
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
                  <span className="block truncate">{order.user.name}</span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {order.user.email}
                  </span>
                </TableCell>
                <TableCell className="hidden md:table-cell">
                  <Thumbnails items={order.items} />
                </TableCell>
                <TableCell>
                  <OrderStatusBadge status={order.status} />
                </TableCell>
                <TableCell className="hidden sm:table-cell">
                  {isShippable(order.status) ? (
                    <ShippingState {...order} />
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </TableCell>
                <TableCell
                  className={`pr-4 text-right font-medium tabular-nums ${order.status === "REFUNDED" || order.status === "CANCELLED" ? "text-muted-foreground line-through" : ""}`}
                >
                  {formatPrice(order.totalAmount)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>
      <div className="text-muted-foreground flex items-center justify-between gap-2 text-xs tabular-nums">
        <span>
          {formatCount(first)}–{formatCount(last)} of{" "}
          {formatCount(orders.total)}
        </span>
        <div className="flex gap-2">
          <Button
            disabled={orders.page === 1}
            onClick={() => update({ page: orders.page - 1 })}
            size="sm"
            variant="outline"
          >
            Previous
          </Button>
          <Button
            disabled={last >= orders.total}
            onClick={() => update({ page: orders.page + 1 })}
            size="sm"
            variant="outline"
          >
            Next
          </Button>
        </div>
      </div>
    </div>
  );
}

function emptyHint(total: number, query: OrdersQuery) {
  if (total > 0) {
    return "This page is past the last order.";
  }
  return query.q || query.status
    ? "Try another search, or clear the filters."
    : "Orders appear here once customers check out.";
}

function Thumbnails({ items }: { items: OrderModel.orderResult["items"] }) {
  const units = items.reduce((sum, { quantity }) => sum + quantity, 0);
  return (
    <div className="flex items-center">
      {items
        .slice(0, 3)
        .map(({ id, productImage }) =>
          productImage ? (
            <img
              alt=""
              className="ring-card -ml-2 size-7 rounded-md object-cover ring-2 first:ml-0"
              height={28}
              key={id}
              loading="lazy"
              src={productImage}
              width={28}
            />
          ) : (
            <span
              className="bg-muted ring-card -ml-2 size-7 rounded-md ring-2 first:ml-0"
              key={id}
            />
          ),
        )}
      <span className="text-muted-foreground ml-2 text-xs tabular-nums">
        {units === 1 ? "1 unit" : `${formatCount(units)} units`}
      </span>
    </div>
  );
}
