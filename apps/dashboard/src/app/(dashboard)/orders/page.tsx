import type { languageCode } from "@rechop/server/modules/locales/model";
import * as OrderModel from "@rechop/server/modules/orders/model";
import { Button } from "@rechop/ui/components/button";
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuTrigger,
  MENU_CONTENT,
  MENU_ITEM,
} from "@rechop/ui/components/dropdown-menu";
import {
  Empty,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from "@rechop/ui/components/empty";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@rechop/ui/components/table";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@rechop/ui/components/toggle-group";
import { Await, defer, defineRoute } from "@teyik0/furin";
import { useInfiniteQuery } from "@teyik0/furin/client";
import { useNavigate, useRouter } from "@teyik0/furin/link";
import { t } from "elysia";
import { CalendarIcon, ListFilterIcon } from "lucide-react";
import type { ComponentProps } from "react";

import type { QueryState } from "../../../components/filters";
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
import { ListSkeleton } from "../../../components/skeletons";
import { Stats } from "../../../components/stats";
import { api } from "../../../lib/api";
import {
  changeOf,
  customerName,
  formatAgo,
  formatAmounts,
  formatCount,
} from "../../../lib/format";
import { OrderRow } from "./components/order-row";
import {
  countOf,
  isOverdue,
  OrderStatusBadge,
  ShippingState,
} from "./components/order-status";
import {
  DATE_SORTS,
  NUMBER_SIGN,
  PAGE_SIZE,
  PAID_STATUSES,
  PERIOD_KEYS,
  PERIODS,
  SHIPPING,
  SHIPPING_STATUSES,
  SORTS,
  STATUS,
  STATUSES,
  TOTAL_SORTS,
} from "./constants";

export const route = defineRoute("/(dashboard)/orders/")
  .config({
    mode: "ssr",
    query: t.Omit(
      OrderModel.getQuery,
      ["skip", "take", "storeId", "locationId"],
      { additionalProperties: false },
    ),
  })
  .loader(({ headers: { cookie }, locale, query }) => {
    const listed = { ...query, status: shownStatuses(query) };
    const list = (async () => {
      const [orders, facets, names] = await Promise.all([
        api.orders.get.live({
          query: { ...listed, skip: 0, take: PAGE_SIZE },
          headers: { cookie },
        }),
        api.orders.facets.get.live({
          query: {
            q: listed.q,
            customerId: listed.customerId,
            status: listed.status,
            shipping: listed.shipping,
            period: listed.period,
            inventoryId: listed.inventoryId,
            discountId: listed.discountId,
          },
          headers: { cookie },
        }),
        filterNames(listed, cookie, locale),
      ]);
      if (orders.error) {
        throw orders.error;
      }
      if (facets.error) {
        throw facets.error;
      }
      return { facets: facets.data, listed, names };
    })();
    return defer({ list });
  })
  .head(() => ({ meta: [{ title: "Orders — Rechop" }] }))
  .page(({ list, query }) => (
    <Page title="Orders">
      <Orders list={list} query={query} />
    </Page>
  ));

async function filterNames(
  { customerId, discountId, inventoryId }: OrdersQuery,
  cookie: string | undefined,
  locale: Promise<languageCode>,
): Promise<FilterNames> {
  const [customer, stock, discount] = await Promise.all([
    customerId
      ? api.customers({ id: customerId }).get.live({ headers: { cookie } })
      : undefined,
    inventoryId
      ? api.inventories({ id: inventoryId }).get.live({ headers: { cookie } })
      : undefined,
    discountId
      ? api.discounts({ id: discountId }).get.live({ headers: { cookie } })
      : undefined,
  ]);
  if (customer?.error && customer.error.status !== 404) {
    throw customer.error;
  }
  if (stock?.error && stock.error.status !== 404) {
    throw stock.error;
  }
  if (discount?.error && discount.error.status !== 404) {
    throw discount.error;
  }
  return {
    customer: customer?.data ? customerName(customer.data) : undefined,
    stock: stock?.data?.name,
    discount: discount?.data?.name[await locale],
  };
}

const toQ = (value: string) =>
  value.trim().replace(NUMBER_SIGN, "") || undefined;
type OrdersQuery = Omit<OrderModel.getQuery, "skip" | "take">;

const shownStatuses = ({ q, status }: OrdersQuery) =>
  status ?? (q ? undefined : PAID_STATUSES);

function statsOf(
  facets: OrderModel.facets,
): ComponentProps<typeof Stats>["items"] {
  const oldest = facets.oldestToPrepare;
  const [only, ...others] = facets.revenue;
  const before = facets.previousRevenue.find(
    ({ currency }) => currency === only?.currency,
  );
  return [
    {
      label: "Revenue · 30 Days",
      value: formatAmounts(facets.revenue),
      ...(only && !others.length && changeOf(only.amount, before?.amount ?? 0)),
    },
    {
      label: "Average Order · 30 Days",
      value: formatAmounts(
        facets.revenue.map(({ amount, currency, orders }) => ({
          amount: Math.round(amount / orders),
          currency,
        })),
      ),
      hint: `${formatCount(facets.paidOrders)} paid`,
    },
    {
      label: "To Prepare",
      value: formatCount(facets.toPrepare),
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

function toggled<T>(list: T[] | undefined, value: T, checked: boolean) {
  const next = new Set(list);
  if (checked) {
    next.add(value);
  } else {
    next.delete(value);
  }
  return next.size ? [...next] : undefined;
}

const statusesOf = (values: string[]) => {
  const picked = STATUSES.filter((status) => values.includes(status));
  return picked.length ? picked : undefined;
};

interface OrdersState {
  facets: OrderModel.facets;
  state: QueryState<OrdersQuery>;
}

interface FilterNames {
  customer?: string;
  discount?: string;
  stock?: string;
}

function Orders({
  list,
  query,
}: {
  list: Promise<{
    facets: OrderModel.facets;
    listed: OrdersQuery;
    names: FilterNames;
  }>;
  query: OrdersQuery;
}) {
  const navigate = useNavigate();
  const state = useQueryState(query, (search) =>
    navigate({ to: "/orders", search, replace: true }),
  );
  return (
    <Await fallback={<ListSkeleton />} resolve={list}>
      {({ facets, listed, names }, stale) => (
        <>
          <Stats items={statsOf(facets)} />
          <OrdersToolbar facets={facets} names={names} state={state} />
          <OrdersTable
            facets={facets}
            listed={listed}
            stale={stale}
            state={state}
          />
        </>
      )}
    </Await>
  );
}

function StatusFilter({ facets, state: [current, update] }: OrdersState) {
  const shown = shownStatuses(current) ?? STATUSES;
  return (
    <FilterGroup>
      {STATUSES.map((status) => (
        <DropdownMenuCheckboxItem
          checked={shown.includes(status)}
          className={MENU_ITEM}
          key={status}
          onCheckedChange={(checked) =>
            update({ status: toggled(shown, status, checked) })
          }
        >
          {STATUS[status]}
          <MenuCount value={facets.status[status]} />
        </DropdownMenuCheckboxItem>
      ))}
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
              shipping: toggled(current.shipping, shipping, checked),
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

function OrdersToolbar({
  facets,
  names,
  state,
}: OrdersState & { names: FilterNames }) {
  const [current, update] = state;
  const statuses = shownStatuses(current) ?? STATUSES;
  const everything = statuses.length === STATUSES.length;
  const shown = countOf(facets, statuses);
  const toPrepare =
    current.shipping?.length === 1 && current.shipping[0] === "PENDING";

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
          multiple
          onValueChange={(values) =>
            update({
              status:
                !everything && values.includes("ALL")
                  ? STATUSES
                  : statusesOf(values),
            })
          }
          spacing={0.5}
          value={everything ? ["ALL"] : statuses}
        >
          {(["ALL", ...STATUSES] as const).map((status) => (
            <ToggleGroupItem
              className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 aria-pressed:shadow-xs"
              key={status}
              value={status}
            >
              {status === "ALL" ? "All" : STATUS[status]}
              <span className="text-muted-foreground text-xs tabular-nums">
                {formatCount(
                  status === "ALL"
                    ? countOf(facets, STATUSES)
                    : facets.status[status],
                )}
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
          ...(current.customerId
            ? [
                {
                  key: "customerId",
                  text: `Customer: ${names.customer ?? "not found"}`,
                  onRemove: () => update({ customerId: undefined }),
                },
              ]
            : []),
          ...(current.inventoryId
            ? [
                {
                  key: "inventoryId",
                  text: `Stock: ${names.stock ?? "deleted"}`,
                  onRemove: () => update({ inventoryId: undefined }),
                },
              ]
            : []),
          ...(current.discountId
            ? [
                {
                  key: "discountId",
                  text: `Discount: ${names.discount ?? "deleted"}`,
                  onRemove: () => update({ discountId: undefined }),
                },
              ]
            : []),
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
                shipping: toggled(current.shipping, shipping, false),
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
          update({
            q: undefined,
            status: undefined,
            shipping: undefined,
            period: undefined,
            customerId: undefined,
            inventoryId: undefined,
            discountId: undefined,
          })
        }
      >
        <span className="tabular-nums">{formatCount(shown)}</span>{" "}
        {shown === 1 ? "order" : "orders"}
        {facets.shipping.PENDING && !current.status?.includes("PENDING") ? (
          <>
            {" · "}
            <Shortcut
              active={toPrepare}
              className="text-warning"
              onClick={() =>
                update({ shipping: toPrepare ? undefined : ["PENDING"] })
              }
            >
              {formatCount(facets.shipping.PENDING)} to prepare
            </Shortcut>
          </>
        ) : null}
      </ActiveFilters>
    </div>
  );
}

function OrdersTable({
  facets,
  listed,
  stale,
  state,
}: OrdersState & { listed: OrdersQuery; stale: boolean }) {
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
        query: { ...listed, skip: index * PAGE_SIZE, take: PAGE_SIZE },
      }),
    { next: (last) => last.length === PAGE_SIZE },
  );
  const orders = [
    ...new Map(
      infinite.pages.flat().map((order) => [order.id, order]),
    ).values(),
  ];
  const total = countOf(facets, listed.status ?? STATUSES);

  if (orders.length === 0 && !infinite.error) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>No orders found</EmptyTitle>
          <EmptyDescription>
            {listed.q ||
            current.status ||
            listed.shipping ||
            listed.period ||
            listed.customerId ||
            listed.inventoryId ||
            listed.discountId
              ? "Try another search, or clear the filters."
              : "Orders appear here once customers pay."}
          </EmptyDescription>
        </EmptyHeader>
      </Empty>
    );
  }

  return (
    <div
      aria-busy={isNavigating || stale}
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
              <OrderRow key={order.id} order={order}>
                <TableCell className="hidden md:table-cell">
                  <Thumbnails items={order.items} />
                </TableCell>
                <TableCell>
                  <OrderStatusBadge status={order.status} />
                </TableCell>
                <TableCell className="hidden sm:table-cell">
                  <ShippingState {...order} />
                </TableCell>
              </OrderRow>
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
