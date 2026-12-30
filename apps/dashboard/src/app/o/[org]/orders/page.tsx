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
import { useRouter } from "@teyik0/furin/link";
import { t } from "elysia";
import {
  BellIcon,
  BellOffIcon,
  CalendarIcon,
  CreditCardIcon,
  Undo2Icon,
} from "lucide-react";
import type { ComponentProps } from "react";

import type { Chip, QueryState } from "../../../../components/filters";
import {
  ActiveFilters,
  ColumnHeader,
  FilterGroup,
  MenuCount,
  SearchInput,
  SortMenu,
  useQueryState,
} from "../../../../components/filters";
import { useNavigate } from "../../../../components/link";
import { LoadMore } from "../../../../components/load-more";
import { LocationFilter } from "../../../../components/location-filter";
import { Page } from "../../../../components/page";
import { ListSkeleton, TableSkeleton } from "../../../../components/skeletons";
import { Stats } from "../../../../components/stats";
import { api } from "../../../../lib/api";
import {
  changeOf,
  customerName,
  formatAgo,
  formatAmounts,
  formatAverages,
  formatCount,
  plural,
} from "../../../../lib/format";
import { localized, organizationPage } from "../../../../lib/links";
import { useOrganization } from "../../../../lib/organization";
import { m } from "../../../../paraglide/messages";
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
  dateSorts,
  dueSorts,
  locationCookie,
  NUMBER_SIGN,
  PERIOD_KEYS,
  PERIODS,
  sorts,
  STATUS,
  STATUSES,
  TAB,
  TABS,
  totalSorts,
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
  shownStatuses,
  stepOf,
  tabOf,
  tabQuery,
} from "./query";

export const route = defineRoute("/o/$org/orders/")
  .config({
    mode: "ssr",
    params: t.Object({ org: t.String() }),
    query: ordersQuery,
  })
  .loader(
    async ({
      catalogLocale,
      cookie: cookies,
      headers: { cookie },
      params,
      query,
      redirect,
    }) => {
      const remembered = cookies[locationCookie(params.org)]?.value;
      if (remembered && isBare(query)) {
        const { data: locations } = await api.locations.get.live({
          headers: { cookie },
        });
        const location =
          locations && locations.length > 1
            ? locations.find(({ id }) => id === remembered)
            : undefined;
        if (location) {
          throw redirect(
            localized(
              organizationPage(params.org, `/orders?locationId=${location.id}`),
            ),
          );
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
          filterNames(query, cookie, catalogLocale),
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
  .head(() => ({ meta: [{ title: `${m.common_nav_orders()} — Rechop` }] }))
  .page(({ list, query }) => (
    <Page title={m.common_nav_orders()}>
      <Orders list={list} query={query} />
    </Page>
  ));

async function filterNames(
  { customerId, discountId, inventoryId }: OrdersQuery,
  cookie: string | undefined,
  catalogLocale: Promise<languageCode>,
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
    discount: discount?.data?.name[await catalogLocale],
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
      label: m.common_revenue_30(),
      value: formatAmounts(facets.revenue),
      ...(only && !others.length && changeOf(only.amount, before?.amount ?? 0)),
    },
    {
      label: m.orders_average_30(),
      value: formatAverages(facets.revenue),
      hint: m.orders_paid_count(plural(facets.paidOrders)),
    },
    {
      label: m.orders_to_prepare(),
      value: formatCount(facets.toPrepare),
      ...(facets.lateToPrepare
        ? {
            hint: m.orders_late({ count: formatCount(facets.lateToPrepare) }),
            tone: "warning",
          }
        : {
            hint: oldest
              ? m.orders_oldest({ ago: formatAgo(oldest) })
              : undefined,
          }),
    },
    {
      label: m.orders_to_ship(),
      value: formatCount(facets.toShip),
      hint: [
        m.orders_in_transit({ count: formatCount(facets.inTransit) }),
        ...(facets.toPickUp
          ? [m.orders_ready_to_pick_up({ count: formatCount(facets.toPickUp) })]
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
  const tab = tabOf(shown);
  const total = tab
    ? countAt(facets, tab)
    : countOf(facets, shownStatuses(shown) ?? STATUSES);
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
          {m.orders_offline()}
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
      title={soundOn ? m.orders_sound_off_hint() : m.orders_sound_on_hint()}
      variant="outline"
    >
      <Icon
        className={soundOn ? "text-success" : "text-warning"}
        data-icon="inline-start"
      />
      {soundOn ? m.orders_sound_off() : m.orders_sound_on()}
    </Button>
  );
}

const countAt = ({ prepared, shipping }: OrderModel.facets, tab: Tab) => {
  if (tab === "PICKUP") {
    return prepared.PICKUP;
  }
  return tab === "PREPARED" ? prepared.HOME : shipping[tab];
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
      aria-label={m.orders_step()}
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
          {tab === "ALL" ? m.orders_tab_all() : TAB[tab]({ what: "orders" })}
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
          {STATUS[status]()}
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
          {m.common_any_time()}
        </DropdownMenuRadioItem>
        {PERIOD_KEYS.map((period) => (
          <DropdownMenuRadioItem
            className={MENU_ITEM}
            key={period}
            value={period}
          >
            {PERIODS[period]()}
          </DropdownMenuRadioItem>
        ))}
      </DropdownMenuRadioGroup>
    </FilterGroup>
  );
}

const remember = async (
  organization: string,
  locationId: string | undefined,
) => {
  if (!locationId) {
    await cookieStore.delete(locationCookie(organization));
    return;
  }
  await cookieStore.set({
    name: locationCookie(organization),
    value: locationId,
    path: "/",
    sameSite: "lax",
    expires: Date.now() + 31_536_000_000,
  });
};

const nameChips = (
  names: FilterNames,
  [current, update]: OrdersState["state"],
): Chip[] => [
  ...(current.customerId
    ? [
        {
          key: "customerId",
          text: names.customer
            ? m.orders_chip_customer({ name: names.customer })
            : m.orders_chip_customer_unknown(),
          onRemove: () => update({ customerId: undefined }),
        },
      ]
    : []),
  ...(current.inventoryId
    ? [
        {
          key: "inventoryId",
          text: names.stock
            ? m.orders_chip_stock({ name: names.stock })
            : m.orders_chip_stock_deleted(),
          onRemove: () => update({ inventoryId: undefined }),
        },
      ]
    : []),
  ...(current.discountId
    ? [
        {
          key: "discountId",
          text: names.discount
            ? m.orders_chip_discount({ name: names.discount })
            : m.orders_chip_discount_deleted(),
          onRemove: () => update({ discountId: undefined }),
        },
      ]
    : []),
];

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
  const organization = useOrganization();

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput
          aria-label={m.orders_search()}
          maxLength={100}
          name="q"
          normalize={toQ}
          onSearch={(q) => update({ q })}
          placeholder={m.orders_search_placeholder()}
          value={current.q}
        />
        <LocationFilter
          onChange={async (locationId) => {
            await remember(organization, locationId);
            invalidatePrefetch(
              localized(organizationPage(organization, "/orders")),
              "page",
            );
            update({ locationId: locationId ?? ALL_LOCATIONS });
          }}
          value={locationOf(current)}
        />
        {current.shipping ? null : (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" />}>
              <CreditCardIcon data-icon="inline-start" />
              {m.orders_payment()}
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
            {current.period ? PERIODS[current.period]() : m.common_any_time()}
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
            {m.orders_withdrawals()}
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
            sorts={sorts()}
          />
        )}
      </div>
      <ActiveFilters
        chips={[
          ...nameChips(names, state),
          ...(current.q
            ? [
                {
                  key: "q",
                  text: m.common_search_chip({ text: current.q }),
                  onRemove: () => update({ q: undefined }),
                },
              ]
            : []),
          ...(current.status ?? []).map((status) => ({
            key: status,
            text: m.orders_chip_payment({ status: STATUS[status]() }),
            onRemove: () =>
              update({ status: toggled(current.status, status, false) }),
          })),
          ...(current.period
            ? [
                {
                  key: "period",
                  text: m.orders_chip_period({
                    period: PERIODS[current.period](),
                  }),
                  onRemove: () => update({ period: undefined }),
                },
              ]
            : []),
          ...(current.withdrawal
            ? [
                {
                  key: "withdrawal",
                  text: m.orders_chip_withdrawal(),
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
        <span className="tabular-nums">{m.orders_count(plural(total))}</span>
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
          <EmptyTitle>{m.orders_none_found()}</EmptyTitle>
          <EmptyDescription>
            {filtered ? m.common_no_match() : m.orders_none_yet()}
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
                  sorts={dateSorts()}
                  title={m.orders_column_order()}
                >
                  <PeriodFilter state={state} />
                </ColumnHeader>
              </TableHead>
              <TableHead>{m.orders_column_customer()}</TableHead>
              <TableHead className="hidden md:table-cell">
                {m.orders_items()}
              </TableHead>
              <TableHead>
                {shown.shipping ? (
                  m.orders_payment()
                ) : (
                  <ColumnHeader
                    filtered={Boolean(current.status)}
                    title={m.orders_payment()}
                  >
                    <StatusFilter facets={facets} state={state} />
                  </ColumnHeader>
                )}
              </TableHead>
              <TableHead className="hidden sm:table-cell">
                <ColumnHeader
                  {...sorting}
                  sorts={dueSorts()}
                  title={m.orders_column_shipping()}
                />
              </TableHead>
              <TableHead className="pr-4 text-right">
                <ColumnHeader
                  align="end"
                  {...sorting}
                  sorts={totalSorts()}
                  title={m.common_total()}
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
        {m.orders_units(plural(units))}
      </span>
    </div>
  );
}
