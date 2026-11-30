import * as OrderModel from "@spice-world/server/modules/orders/model";
import { Button } from "@spice-world/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MENU_CONTENT,
  MENU_ITEM,
} from "@spice-world/ui/components/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@spice-world/ui/components/empty";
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
import { useInfiniteQuery } from "@teyik0/furin/client";
import { Link, useNavigate, useRouter } from "@teyik0/furin/link";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";
import { CalendarIcon, ListFilterIcon } from "lucide-react";
import type { ComponentProps } from "react";

import type { QueryState, SortOption } from "../../../components/filters";
import {
  ActiveFilters,
  ColumnHeader,
  FilterGroup,
  MenuCount,
  SearchInput,
  Shortcut,
  SortMenu,
  useQueryState,
} from "../../../components/filters";
import { LoadMore } from "../../../components/load-more";
import { Page } from "../../../components/page";
import { Stats } from "../../../components/stats";
import { api } from "../../../lib/api";
import {
  changeOf,
  formatAgo,
  formatCount,
  formatPrice,
  label,
} from "../../../lib/format";
import {
  isOverdue,
  isShippable,
  OrderStatusBadge,
  ShippingState,
} from "./components/order-status";

const PAGE_SIZE = 25;
const NUMBER_SIGN = /^#/u;
const toQ = (value: string) =>
  value.trim().replace(NUMBER_SIGN, "") || undefined;
const STATUSES = OrderModel.OrderStatus.anyOf.map(({ const: s }) => s);
const SHIPPING_STATUSES = OrderModel.ShippingStatus.anyOf.map(
  ({ const: s }) => s,
);
const SHIPPING = {
  PENDING: "Not Shipped",
  SHIPPED: "Shipped",
  DELIVERED: "Delivered",
} satisfies Record<OrderModel.ShippingStatus, string>;
const PERIODS = {
  "1d": "Last 24 Hours",
  "7d": "Last 7 Days",
  "30d": "Last 30 Days",
  "90d": "Last 90 Days",
  "365d": "Last 12 Months",
} satisfies Record<OrderModel.OrderPeriod, string>;
const PERIOD_KEYS = OrderModel.OrderPeriod.anyOf.map(({ const: p }) => p);
const SORTS = { createdAt: "Date", totalAmount: "Total" } satisfies Record<
  NonNullable<OrderModel.getQuery["sortBy"]>,
  string
>;

type OrderSort = SortOption<NonNullable<OrdersQuery["sortBy"]>>;
const DATE_SORTS: OrderSort[] = [
  ["createdAt", "desc", "Newest First"],
  ["createdAt", "asc", "Oldest First"],
];
const TOTAL_SORTS: OrderSort[] = [
  ["totalAmount", "desc", "Highest First"],
  ["totalAmount", "asc", "Lowest First"],
];

const ordersQuery = t.Omit(OrderModel.getQuery, ["page", "limit"], {
  additionalProperties: false,
});
type OrdersQuery = UnwrapSchema<typeof ordersQuery>;

export const route = defineRoute("/(dashboard)/orders/")
  .config({ mode: "ssr", query: ordersQuery })
  .loader(async ({ headers: { cookie }, query }) => {
    const [orders, facets] = await Promise.all([
      api.orders.get.live({
        query: { ...query, page: 1, limit: PAGE_SIZE },
        headers: { cookie },
      }),
      api.orders.facets.get({
        query: {
          q: query.q,
          status: query.status,
          shipping: query.shipping,
          period: query.period,
        },
        headers: { cookie },
      }),
    ]);
    if (orders.error) {
      throw orders.error;
    }
    if (facets.error) {
      throw facets.error;
    }
    return { facets: facets.data };
  })
  .head(() => ({ meta: [{ title: "Orders — Spice World" }] }))
  .page(({ facets, query }) => (
    <Page title="Orders">
      <Stats items={statsOf(facets)} />
      <Orders facets={facets} query={query} />
    </Page>
  ));

function statsOf(
  facets: OrderModel.facets,
): ComponentProps<typeof Stats>["items"] {
  const oldest = facets.oldestToFulfil;
  return [
    {
      label: "Revenue · 30 Days",
      value: formatPrice(facets.revenue),
      ...changeOf(facets.revenue, facets.previousRevenue),
    },
    {
      label: "Average Order · 30 Days",
      value: facets.paidOrders
        ? formatPrice(Math.round(facets.revenue / facets.paidOrders))
        : "—",
      hint: `${formatCount(facets.paidOrders)} paid`,
    },
    {
      label: "To Fulfil",
      value: formatCount(facets.toFulfil),
      hint: oldest ? `oldest ${formatAgo(oldest)}` : undefined,
      tone: isOverdue(oldest) ? "warning" : undefined,
    },
    {
      label: "To Ship",
      value: formatCount(facets.toShip),
      hint: `${formatCount(facets.inTransit)} in transit`,
    },
  ];
}

const countAll = (facets: OrderModel.facets) =>
  Object.values(facets.status).reduce((a, b) => a + b, 0);

const toggleShipping = (
  shipping: OrdersQuery["shipping"],
  value: OrderModel.ShippingStatus,
  checked: boolean,
) => {
  const next = new Set(shipping);
  if (checked) {
    next.add(value);
  } else {
    next.delete(value);
  }
  return next.size ? [...next] : undefined;
};

interface OrdersState {
  facets: OrderModel.facets;
  state: QueryState<OrdersQuery>;
}

function Orders({
  facets,
  query,
}: {
  facets: OrderModel.facets;
  query: OrdersQuery;
}) {
  const navigate = useNavigate();
  const state = useQueryState(query, (search) =>
    navigate({ to: "/orders", search, replace: true }),
  );
  return (
    <>
      <OrdersToolbar facets={facets} state={state} />
      <OrdersTable facets={facets} query={query} state={state} />
    </>
  );
}

function StatusFilter({ facets, state: [current, update] }: OrdersState) {
  return (
    <FilterGroup>
      <DropdownMenuRadioGroup
        onValueChange={(value) =>
          update({ status: STATUSES.find((s) => s === value) })
        }
        value={current.status ?? "ALL"}
      >
        {(["ALL", ...STATUSES] as const).map((status) => (
          <DropdownMenuRadioItem
            className={MENU_ITEM}
            key={status}
            value={status}
          >
            {label(status)}
            <MenuCount
              value={
                status === "ALL" ? countAll(facets) : facets.status[status]
              }
            />
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </FilterGroup>
  );
}

function ShippingFilter({ facets, state: [current, update] }: OrdersState) {
  return (
    <FilterGroup>
      {SHIPPING_STATUSES.map((shipping) => (
        <DropdownMenuCheckboxItem
          checked={current.shipping?.includes(shipping) ?? false}
          className={MENU_ITEM}
          key={shipping}
          onCheckedChange={(checked) =>
            update({
              shipping: toggleShipping(current.shipping, shipping, checked),
            })
          }
        >
          {SHIPPING[shipping]}
          <MenuCount value={facets.shipping[shipping]} />
        </DropdownMenuCheckboxItem>
      ))}
    </FilterGroup>
  );
}

function PeriodFilter({
  state: [current, update],
}: Pick<OrdersState, "state">) {
  return (
    <FilterGroup>
      <DropdownMenuRadioGroup
        onValueChange={(value) =>
          update({ period: PERIOD_KEYS.find((p) => p === value) })
        }
        value={current.period ?? "any"}
      >
        <DropdownMenuRadioItem className={MENU_ITEM} value="any">
          Any Time
        </DropdownMenuRadioItem>
        {PERIOD_KEYS.map((period) => (
          <DropdownMenuRadioItem
            className={MENU_ITEM}
            key={period}
            value={period}
          >
            {PERIODS[period]}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </FilterGroup>
  );
}

function OrdersToolbar({ facets, state }: OrdersState) {
  const [current, update] = state;
  const all = countAll(facets);
  const toShip =
    current.status === "FULFILLED" &&
    current.shipping?.length === 1 &&
    current.shipping[0] === "PENDING";

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          aria-label="Search orders"
          maxLength={100}
          name="q"
          normalize={toQ}
          onSearch={(q) => update({ q })}
          placeholder="Order number, email or name…"
          value={current.q}
        />
        <ToggleGroup
          aria-label="Status"
          className="bg-muted max-w-full overflow-x-auto p-0.5"
          onValueChange={([value]) => {
            if (value) {
              update({ status: STATUSES.find((s) => s === value) });
            }
          }}
          spacing={0.5}
          value={[current.status ?? "ALL"]}
        >
          {(["ALL", ...STATUSES] as const).map((status) => (
            <ToggleGroupItem
              className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 aria-pressed:shadow-xs"
              key={status}
              value={status}
            >
              {label(status)}
              <span className="text-muted-foreground text-xs tabular-nums">
                {formatCount(status === "ALL" ? all : facets.status[status])}
              </span>
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" />}>
            <ListFilterIcon data-icon="inline-start" />
            Shipping
            {current.shipping ? (
              <span className="tabular-nums">· {current.shipping.length}</span>
            ) : null}
          </DropdownMenuTrigger>
          <DropdownMenuContent className={MENU_CONTENT}>
            <ShippingFilter facets={facets} state={state} />
          </DropdownMenuContent>
        </DropdownMenu>
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" />}>
            <CalendarIcon data-icon="inline-start" />
            {current.period ? PERIODS[current.period] : "Any Time"}
          </DropdownMenuTrigger>
          <DropdownMenuContent className={MENU_CONTENT}>
            <PeriodFilter state={state} />
          </DropdownMenuContent>
        </DropdownMenu>
        <SortMenu
          onChange={update}
          sortBy={current.sortBy ?? "createdAt"}
          sortDir={current.sortDir ?? "desc"}
          sorts={SORTS}
        />
      </div>
      <ActiveFilters
        chips={[
          ...(current.q
            ? [
                {
                  key: "q",
                  text: `Search: “${current.q}”`,
                  onRemove: () => update({ q: undefined }),
                },
              ]
            : []),
          ...(current.shipping ?? []).map((shipping) => ({
            key: shipping,
            text: `Shipping: ${SHIPPING[shipping]}`,
            onRemove: () =>
              update({
                shipping: toggleShipping(current.shipping, shipping, false),
              }),
          })),
          ...(current.period
            ? [
                {
                  key: "period",
                  text: `Period: ${PERIODS[current.period]}`,
                  onRemove: () => update({ period: undefined }),
                },
              ]
            : []),
        ]}
        onClear={() =>
          update({ q: undefined, shipping: undefined, period: undefined })
        }
      >
        <span className="tabular-nums">
          {formatCount(current.status ? facets.status[current.status] : all)}
        </span>{" "}
        orders
        {facets.toShipInPeriod ? (
          <>
            {" · "}
            <Shortcut
              active={toShip}
              className="text-warning"
              onClick={() =>
                update(
                  toShip
                    ? { status: undefined, shipping: undefined }
                    : { status: "FULFILLED", shipping: ["PENDING"] },
                )
              }
            >
              {formatCount(facets.toShipInPeriod)} to ship
            </Shortcut>
          </>
        ) : null}
      </ActiveFilters>
    </div>
  );
}

function OrdersTable({
  facets,
  query,
  state,
}: OrdersState & { query: OrdersQuery }) {
  const [current, update] = state;
  const sorting = {
    sortBy: current.sortBy ?? "createdAt",
    sortDir: current.sortDir ?? "desc",
    onSort: update,
  };
  const { isNavigating } = useRouter();
  const infinite = useInfiniteQuery(
    (index) =>
      api.orders.get.live({
        query: { ...query, page: index + 1, limit: PAGE_SIZE },
      }),
    { next: (last) => last.page * last.limit < last.total },
  );
  const orders = [
    ...new Map(
      infinite.pages
        .flatMap(({ items }) => items)
        .map((order) => [order.id, order]),
    ).values(),
  ];
  const total = infinite.pages[0]?.total ?? 0;

  if (orders.length === 0 && !infinite.error) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>No orders found</EmptyTitle>
          <EmptyDescription>
            {query.q || query.status || query.shipping || query.period
              ? "Try another search, or clear the filters."
              : "Orders appear here once customers check out."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div
      aria-busy={isNavigating}
      className="flex flex-col gap-3 transition-opacity aria-busy:opacity-60"
    >
      <div className="bg-card overflow-hidden rounded-xl border">
        <Table>
          <TableHeader>
            <TableRow className="hover:bg-transparent">
              <TableHead className="pl-4">
                <ColumnHeader
                  {...sorting}
                  filtered={Boolean(current.period)}
                  sorts={DATE_SORTS}
                  title="Order"
                >
                  <PeriodFilter state={state} />
                </ColumnHeader>
              </TableHead>
              <TableHead>Customer</TableHead>
              <TableHead className="hidden md:table-cell">Items</TableHead>
              <TableHead>
                <ColumnHeader filtered={Boolean(current.status)} title="Status">
                  <StatusFilter facets={facets} state={state} />
                </ColumnHeader>
              </TableHead>
              <TableHead className="hidden sm:table-cell">
                <ColumnHeader
                  filtered={Boolean(current.shipping)}
                  title="Shipping"
                >
                  <ShippingFilter facets={facets} state={state} />
                </ColumnHeader>
              </TableHead>
              <TableHead className="pr-4 text-right">
                <ColumnHeader
                  align="end"
                  {...sorting}
                  sorts={TOTAL_SORTS}
                  title="Total"
                />
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {orders.map((order) => (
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
      <LoadMore {...infinite} loaded={orders.length} total={total} />
    </div>
  );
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
