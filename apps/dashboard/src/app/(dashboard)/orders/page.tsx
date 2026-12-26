import type { languageCode } from "@rechop/server/modules/locales/model";
import type * as OrderModel from "@rechop/server/modules/orders/model";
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
import { useQuery } from "@teyik0/furin/client";
import { useNavigate, useRouter } from "@teyik0/furin/link";
import {
  BellIcon,
  BellOffIcon,
  CalendarIcon,
  CreditCardIcon,
  Undo2Icon,
} from "lucide-react";
import type { ComponentProps } from "react";

import type { QueryState } from "../../../components/filters";
import {
  ActiveFilters,
  ColumnHeader,
  FilterGroup,
  MenuCount,
  SearchInput,
  SortMenu,
  useQueryState,
} from "../../../components/filters";
import { LoadMore } from "../../../components/load-more";
import { LocationFilter } from "../../../components/location-filter";
import { Page } from "../../../components/page";
import { ListSkeleton, TableSkeleton } from "../../../components/skeletons";
import { Stats } from "../../../components/stats";
import { api } from "../../../lib/api";
import {
  changeOf,
  customerName,
  formatAgo,
  formatAmounts,
  formatAverages,
  formatCount,
} from "../../../lib/format";
import { OrderRow } from "./components/order-row";
import { countOf, OrderBadges, ShippingState } from "./components/order-status";
import { ParcelsList } from "./components/parcels-list";
import { turnSoundOff, turnSoundOn } from "./components/sound";
import { useAwake } from "./components/use-awake";
import { useNewOrders } from "./components/use-new-orders";
import type { OrderPages } from "./components/use-order-pages";
import { useOrderPages } from "./components/use-order-pages";
import {
  ALL_LOCATIONS,
  DATE_SORTS,
  DUE_SORTS,
  LOCATION_COOKIE,
  NUMBER_SIGN,
  PERIOD_KEYS,
  PERIODS,
  SORTS,
  STATUS,
  STATUSES,
  TAB,
  TABS,
  TOTAL_SORTS,
} from "./constants";
import type { Tab } from "./constants";
import type { OrdersQuery } from "./query";
import {
  facetsOf,
  isBare,
  listOf,
  locationOf,
  ordersQuery,
  pageQuery,
  shippedTo,
  shownStatuses,
  stepOf,
  tabOf,
  tabQuery,
} from "./query";

export const route = defineRoute("/(dashboard)/orders/")
  .config({ mode: "ssr", query: ordersQuery })
  .loader(
    async ({
      cookie: cookies,
      headers: { cookie },
      locale,
      query,
      redirect,
    }) => {
      const remembered = cookies[LOCATION_COOKIE]?.value;
      if (remembered && isBare(query)) {
        const { data: locations } = await api.locations.get.live({
          headers: { cookie },
        });
        const location =
          locations && locations.length > 1
            ? locations.find(({ id }) => id === remembered)
            : undefined;
        if (location) {
          throw redirect(`/orders?locationId=${location.id}`);
        }
      }
      const list = (async () => {
        const [orders, facets, locations, names] = await Promise.all([
          api.orders.get.live({
            query: pageQuery(listOf(query)),
            headers: { cookie },
          }),
          api.orders.facets.get.live({
            query: facetsOf(query),
            headers: { cookie },
          }),
          api.locations.get.live({ headers: { cookie } }),
          filterNames(query, cookie, locale),
        ]);
        if (orders.error) {
          throw orders.error;
        }
        if (facets.error) {
          throw facets.error;
        }
        if (locations.error) {
          throw locations.error;
        }
        return {
          facets: facets.data,
          locations: locations.data,
          names,
          orders: orders.data,
          shown: query,
        };
      })();
      return defer({ list });
    },
  )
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
      value: formatAverages(facets.revenue),
      hint: `${formatCount(facets.paidOrders)} paid`,
    },
    {
      label: "To Prepare",
      value: formatCount(facets.toPrepare),
      ...(facets.lateToPrepare
        ? { hint: `${formatCount(facets.lateToPrepare)} late`, tone: "warning" }
        : { hint: oldest ? `oldest ${formatAgo(oldest)}` : undefined }),
    },
    {
      label: "To Ship",
      value: formatCount(facets.toShip),
      hint: [
        `${formatCount(facets.inTransit)} in transit`,
        ...(facets.toPickUp
          ? [`${formatCount(facets.toPickUp)} to pick up`]
          : []),
      ].join(" · "),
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
    names: FilterNames;
    shown: OrdersQuery;
  }>;
  query: OrdersQuery;
}) {
  const navigate = useNavigate();
  const state = useQueryState(query, (search) =>
    navigate({
      to: "/orders",
      search: isBare(search) ? { locationId: ALL_LOCATIONS } : search,
      replace: true,
    }),
  );
  return (
    <Await
      fallback={query.shipping ? <TableSkeleton /> : <ListSkeleton />}
      resolve={list}
    >
      {(loaded, stale) => (
        <OrdersView {...loaded} stale={stale} state={state} />
      )}
    </Await>
  );
}

function OrdersView({
  facets: loaded,
  names,
  shown,
  stale,
  state,
}: OrdersState & {
  names: FilterNames;
  shown: OrdersQuery;
  stale: boolean;
}) {
  const { data: facets = loaded } = useQuery(
    api.orders.facets.get.live({ query: facetsOf(shown) }),
  );
  const pages = useOrderPages(shown);
  const { live, soundOn } = useNewOrders({
    facets,
    reload: pages.reload,
    shown,
  });
  const step = stepOf(shown);
  useAwake(soundOn || step === "PENDING");
  const total = totalOf(facets, shown);
  const filtered = Boolean(
    shown.q ||
    shown.status ||
    shown.period ||
    shown.customerId ||
    shown.inventoryId ||
    shown.discountId ||
    shown.withdrawal,
  );
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <StepTabs facets={facets} state={state} />
        <SoundButton soundOn={soundOn} />
      </div>
      {live ? null : (
        <p className="text-warning text-sm" role="alert">
          Rechop does not answer: new orders neither show nor ring. Check the
          connection, then reload the page if this stays.
        </p>
      )}
      {shown.shipping ? null : <Stats items={statsOf(facets)} />}
      <OrdersToolbar
        facets={facets}
        names={names}
        state={state}
        total={total}
      />
      {step ? (
        <ParcelsList
          filtered={filtered}
          pages={pages}
          query={shown}
          stale={stale}
          step={step}
          total={total}
        />
      ) : (
        <OrdersTable
          facets={facets}
          filtered={filtered || Boolean(shown.shipping)}
          pages={pages}
          shown={shown}
          stale={stale}
          state={state}
          total={total}
        />
      )}
    </div>
  );
}

function SoundButton({ soundOn }: { soundOn: boolean }) {
  const Icon = soundOn ? BellIcon : BellOffIcon;
  return (
    <Button
      onClick={soundOn ? turnSoundOff : turnSoundOn}
      title={
        soundOn
          ? "Each new order to prepare rings"
          : "Ring at each new order to prepare"
      }
      variant="outline"
    >
      <Icon
        className={soundOn ? "text-success" : "text-warning"}
        data-icon="inline-start"
      />
      {soundOn ? "Turn Sound Off" : "Turn Sound On"}
    </Button>
  );
}
const totalOf = (facets: OrderModel.facets, shown: OrdersQuery) => {
  if (shown.shipping === "PREPARED") {
    return shippedTo(shown).reduce(
      (sum, method) => sum + facets.prepared[method],
      0,
    );
  }
  return shown.shipping
    ? facets.shipping[shown.shipping]
    : countOf(facets, shownStatuses(shown) ?? STATUSES);
};

const countAt = ({ prepared, shipping }: OrderModel.facets, tab: Tab) => {
  if (tab === "PICKUP") {
    return prepared.PICKUP;
  }
  return tab === "PREPARED" ? prepared.HOME + prepared.RELAY : shipping[tab];
};

function StepTabs({ facets, state: [current, update] }: OrdersState) {
  const { data: locations = [] } = useQuery(api.locations.get.live());
  const selected = tabOf(current);
  const collects =
    selected === "PICKUP" ||
    countAt(facets, "PICKUP") > 0 ||
    locations.some(({ pickup }) => pickup);
  const tabs = TABS.filter((tab) => collects || tab !== "PICKUP");
  const all = countOf(
    facets,
    shownStatuses({ ...current, status: undefined }) ?? STATUSES,
  );
  return (
    <ToggleGroup
      aria-label="Step"
      className="bg-muted max-w-full self-start overflow-x-auto p-0.5"
      onValueChange={([value = selected]) =>
        update({
          ...tabQuery(TABS.find((tab) => tab === value)),
          status: undefined,
        })
      }
      spacing={0.5}
      value={[selected ?? "ALL"]}
    >
      {(["ALL", ...tabs] as const).map((tab) => (
        <ToggleGroupItem
          className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-7 aria-pressed:shadow-xs"
          key={tab}
          value={tab}
        >
          {tab === "ALL" ? "All" : TAB[tab]}
          <span className="text-muted-foreground text-xs tabular-nums">
            {formatCount(tab === "ALL" ? all : countAt(facets, tab))}
          </span>
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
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

const remember = async (locationId: string | undefined) => {
  if (!locationId) {
    await cookieStore.delete(LOCATION_COOKIE);
    return;
  }
  await cookieStore.set({
    name: LOCATION_COOKIE,
    value: locationId,
    path: "/",
    sameSite: "lax",
    expires: Date.now() + 31_536_000_000,
  });
};

function OrdersToolbar({
  facets,
  names,
  state,
  total,
}: OrdersState & {
  names: FilterNames;
  total: OrderModel.facets["shipping"]["PENDING"];
}) {
  const [current, update] = state;
  const { invalidatePrefetch } = useRouter();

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
        <LocationFilter
          onChange={async (locationId) => {
            await remember(locationId);
            invalidatePrefetch("/orders", "page");
            update({ locationId: locationId ?? ALL_LOCATIONS });
          }}
          value={locationOf(current)}
        />
        {current.shipping ? null : (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" />}>
              <CreditCardIcon data-icon="inline-start" />
              Payment
              {current.status ? (
                <span className="tabular-nums">· {current.status.length}</span>
              ) : null}
            </DropdownMenuTrigger>
            <DropdownMenuContent className={MENU_CONTENT}>
              <StatusFilter facets={facets} state={state} />
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" />}>
            <CalendarIcon data-icon="inline-start" />
            {current.period ? PERIODS[current.period] : "Any Time"}
          </DropdownMenuTrigger>
          <DropdownMenuContent className={MENU_CONTENT}>
            <PeriodFilter state={state} />
          </DropdownMenuContent>
        </DropdownMenu>
        {facets.withdrawals || current.withdrawal ? (
          <Button
            aria-pressed={current.withdrawal === "OPEN"}
            className="aria-pressed:bg-accent"
            onClick={() =>
              update(
                current.withdrawal
                  ? { withdrawal: undefined }
                  : {
                      delivery: undefined,
                      period: undefined,
                      shipping: undefined,
                      status: undefined,
                      withdrawal: "OPEN",
                    },
              )
            }
            variant="outline"
          >
            <Undo2Icon data-icon="inline-start" />
            Withdrawals
            <span className="tabular-nums">
              · {formatCount(facets.withdrawals)}
            </span>
          </Button>
        ) : null}
        {stepOf(current) ? null : (
          <SortMenu
            onChange={update}
            sortBy={current.sortBy ?? "createdAt"}
            sortDir={current.sortDir ?? "desc"}
            sorts={SORTS}
          />
        )}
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
          ...(current.status ?? []).map((status) => ({
            key: status,
            text: `Payment: ${STATUS[status]}`,
            onRemove: () =>
              update({ status: toggled(current.status, status, false) }),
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
          ...(current.withdrawal
            ? [
                {
                  key: "withdrawal",
                  text: "Withdrawal to refund",
                  onRemove: () => update({ withdrawal: undefined }),
                },
              ]
            : []),
        ]}
        onClear={() =>
          update({
            q: undefined,
            status: undefined,
            period: undefined,
            customerId: undefined,
            inventoryId: undefined,
            discountId: undefined,
            withdrawal: undefined,
          })
        }
      >
        <span className="tabular-nums">{formatCount(total)}</span>{" "}
        {total === 1 ? "order" : "orders"}
      </ActiveFilters>
    </div>
  );
}

function OrdersTable({
  facets,
  filtered,
  pages: { infinite, orders },
  shown,
  stale,
  state,
  total,
}: OrdersState & {
  filtered: boolean;
  pages: OrderPages;
  shown: OrdersQuery;
  stale: boolean;
  total: OrderModel.facets["shipping"]["PENDING"];
}) {
  const [current, update] = state;
  const sorting = {
    sortBy: current.sortBy ?? "createdAt",
    sortDir: current.sortDir ?? "desc",
    onSort: update,
  };
  const { isNavigating } = useRouter();

  if (orders.length === 0 && !infinite.error) {
    return (
      <Empty className="border">
        <EmptyHeader>
          <EmptyTitle>No orders found</EmptyTitle>
          <EmptyDescription>
            {filtered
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
                {shown.shipping ? (
                  "Payment"
                ) : (
                  <ColumnHeader
                    filtered={Boolean(current.status)}
                    title="Payment"
                  >
                    <StatusFilter facets={facets} state={state} />
                  </ColumnHeader>
                )}
              </TableHead>
              <TableHead className="hidden sm:table-cell">
                <ColumnHeader {...sorting} sorts={DUE_SORTS} title="Shipping" />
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
                  <OrderBadges order={order} />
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
