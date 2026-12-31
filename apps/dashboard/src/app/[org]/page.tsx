import { originOf } from "@rechop/server/lib/hosts/origins";
import type * as InventoryModel from "@rechop/server/modules/inventories/model";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import { Button } from "@rechop/ui/components/button";
import { Skeleton } from "@rechop/ui/components/skeleton";
import { Table, TableBody, TableCell } from "@rechop/ui/components/table";
import { Await, defer, defineRoute } from "@teyik0/furin";
import { useQuery } from "@teyik0/furin/client";
import { t } from "elysia";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRightIcon,
  BanIcon,
  ChevronRightIcon,
  ClockIcon,
  PlusIcon,
  StoreIcon,
  TriangleAlertIcon,
  TruckIcon,
  Undo2Icon,
} from "lucide-react";
import type { ReactNode } from "react";

import { Link } from "../../components/link";
import { Page } from "../../components/page";
import { Panel } from "../../components/panel";
import { ROW_LINK } from "../../components/row-link";
import { problemLines } from "../../components/toaster";
import { api } from "../../lib/api";
import {
  formatAgo,
  formatCount,
  formatStock,
  formatToday,
  plural,
  stockAlert,
} from "../../lib/format";
import { m } from "../../paraglide/messages";
import { EuSales } from "./components/eu-sales";
import type { setupState, storeLaunch } from "./components/open-your-store";
import { OpenYourStore } from "./components/open-your-store";
import type { revenueByPeriod } from "./components/revenue";
import { Kpis, PERIODS, RevenuePanel } from "./components/revenue";
import {
  GREETINGS,
  hourIn,
  ICON_TONE,
  LOW_STOCK,
  RECENT_ORDERS,
  ROW,
  VIEW_ALL,
} from "./constants";
import { OrderRow } from "./orders/components/order-row";
import { OrderBadges } from "./orders/components/order-status";
import { ALL_LOCATIONS } from "./orders/constants";

export const route = defineRoute("/$org/")
  .config({ mode: "ssr", params: t.Object({ org: t.String() }) })
  .loader(({ headers: { cookie }, request }) => {
    const orders = (async () => {
      const { data, error } = await api.orders.facets.get.live({
        query: {},
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
      return data;
    })();
    const stocks = (async () => {
      const { data, error } = await api.inventories.facets.get.live({
        query: {},
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
      return data;
    })();
    const customers = (async () => {
      const { data, error } = await api.customers.facets.get({
        query: {},
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
      return data;
    })();
    const revenue = (async () => {
      const periods = await Promise.all(
        PERIODS.map((period) =>
          api.orders.revenue.get.live({
            query: { period },
            headers: { cookie },
          }),
        ),
      );
      for (const { error } of periods) {
        if (error) {
          throw error;
        }
      }
      return Object.fromEntries(
        PERIODS.map((period, i) => [period, periods[i]?.data]),
      ) as revenueByPeriod;
    })();
    const recentOrders = (async () => {
      const { data, error } = await api.orders.get.live({
        query: RECENT_ORDERS,
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
      return data;
    })();
    const lowStock = (async () => {
      const { data, error } = await api.inventories.get.live({
        query: LOW_STOCK,
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
      return data;
    })();
    const euSales = (async () => {
      const { data, error } = await api.orders["eu-sales"].get({
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
      return data;
    })();

    const setup = (async (): Promise<setupState> => {
      const { data: stores, error } = await api.stores.get({
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
      const launches = await Promise.all(
        stores.map(async ({ handle, id, name }) => {
          const { data, error: failed } = await api
            .stores({ storeId: id })
            .launch.get({ headers: { cookie } });
          return failed ? null : { ...data, handle, id, name };
        }),
      );
      return {
        several: stores.length > 1,
        unready: launches.filter(
          (launch): launch is storeLaunch => launch !== null && !launch.ready,
        ),
      };
    })();

    return defer({
      mcpUrl: `${originOf(new URL(request.url).host)}/mcp`,
      setup,
      euSales,
      orders,
      stocks,
      customers,
      revenue,
      recentOrders,
      lowStock,
    });
  })
  .head(() => ({ meta: [{ title: `${m.common_nav_home()} — Rechop` }] }))
  .page(
    ({
      euSales,
      lowStock,
      mcpUrl,
      orders,
      recentOrders,
      revenue,
      setup,
      stocks,
      user,
      customers,
    }) => (
      <Page title={m.common_nav_home()}>
        <Greeting name={user.name} orders={orders} />

        <Await errorElement={null} fallback={null} resolve={setup}>
          {(state) => <OpenYourStore {...state} mcpUrl={mcpUrl} />}
        </Await>
        <Await errorElement={null} fallback={null} resolve={euSales}>
          {(sales) => <EuSales {...sales} />}
        </Await>

        <Await
          errorElement={<Quiet>{m.home_numbers_failed()}</Quiet>}
          fallback={<Skeleton className="h-[74px] rounded-xl" />}
          resolve={revenue}
        >
          {(periods) => (
            <Await
              errorElement={<Quiet>{m.home_numbers_failed()}</Quiet>}
              fallback={<Skeleton className="h-[74px] rounded-xl" />}
              resolve={customers}
            >
              {(facets) => <Kpis customers={facets} revenue={periods["30d"]} />}
            </Await>
          )}
        </Await>

        <div className="grid gap-6 @4xl/main:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Await
            errorElement={<Quiet>{m.home_revenue_failed()}</Quiet>}
            fallback={<Skeleton className="h-96 rounded-xl" />}
            resolve={revenue}
          >
            {(periods) => <RevenuePanel revenue={periods} />}
          </Await>
          <Await
            errorElement={<Quiet>{m.home_attention_failed()}</Quiet>}
            fallback={<Skeleton className="h-96 rounded-xl" />}
            resolve={orders}
          >
            {(ordersFacets) => (
              <Await
                errorElement={<Quiet>{m.home_attention_failed()}</Quiet>}
                fallback={<Skeleton className="h-96 rounded-xl" />}
                resolve={stocks}
              >
                {(stocksFacets) => (
                  <NeedsAttention orders={ordersFacets} stocks={stocksFacets} />
                )}
              </Await>
            )}
          </Await>
        </div>

        <div className="grid gap-6 @4xl/main:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Await
            fallback={<Skeleton className="h-80 rounded-xl" />}
            resolve={recentOrders}
          >
            {() => <RecentOrders />}
          </Await>
          <Await
            fallback={<Skeleton className="h-80 rounded-xl" />}
            resolve={lowStock}
          >
            {() => <LowStock />}
          </Await>
        </div>
      </Page>
    ),
  );

function Greeting({
  name,
  orders,
}: {
  name: string;
  orders: Promise<OrderModel.facets>;
}) {
  const now = new Date();
  const hour = Number(hourIn.format(now));
  const [, greet] = GREETINGS.find(([from]) => hour >= from) ?? GREETINGS[2];
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h1
          className="text-2xl font-semibold tracking-tight text-balance"
          suppressHydrationWarning
        >
          {greet({ name })}
        </h1>
        <p
          className="text-muted-foreground text-sm text-pretty first-letter:uppercase"
          suppressHydrationWarning
        >
          {formatToday(now)} ·{" "}
          <Await
            errorElement={null}
            fallback={
              <span className="bg-muted inline-block h-3.5 w-52 animate-pulse rounded-md align-middle" />
            }
            resolve={orders}
          >
            {({ toPrepare }) =>
              toPrepare
                ? m.home_waiting(plural(toPrepare))
                : m.home_all_prepared()
            }
          </Await>
        </p>
      </div>
      <div className="flex gap-2">
        <Button
          nativeButton={false}
          render={<Link to="/orders" />}
          variant="outline"
        >
          {m.home_view_orders()}
        </Button>
        <Button nativeButton={false} render={<Link to="/products/new" />}>
          <PlusIcon data-icon="inline-start" />
          {m.home_new_product()}
        </Button>
      </div>
    </header>
  );
}

function Attention({
  children,
  count,
  hint,
  icon: Icon,
  tone = "neutral",
}: {
  children: ReactNode;
  count: number;
  hint: string;
  icon: LucideIcon;
  tone?: keyof typeof ICON_TONE;
}) {
  return (
    <li className={`${ROW} py-3`}>
      <span
        className={`grid size-8 shrink-0 place-items-center rounded-lg ${ICON_TONE[count ? tone : "neutral"]}`}
      >
        <Icon aria-hidden="true" className="size-4" />
      </span>
      <div className="min-w-0 flex-1 text-sm">
        {children}
        <span className="text-muted-foreground block truncate text-xs">
          {hint}
        </span>
      </div>
      <span
        className={`text-lg font-semibold tabular-nums ${count ? "" : "text-muted-foreground"}`}
      >
        {formatCount(count)}
      </span>
      <ChevronRightIcon
        aria-hidden="true"
        className="text-muted-foreground size-4"
      />
    </li>
  );
}

function NeedsAttention({
  orders,
  stocks,
}: {
  orders: OrderModel.facets;
  stocks: InventoryModel.facets;
}) {
  const oldest = orders.oldestToPrepare;
  const inTime = oldest
    ? m.home_oldest({ ago: formatAgo(oldest) })
    : m.home_caught_up();
  const waiting = orders.lateToPrepare
    ? m.orders_late({ count: formatCount(orders.lateToPrepare) })
    : inTime;
  return (
    <Panel title={m.home_attention()}>
      <ul className="divide-y">
        <Attention
          count={orders.toPrepare}
          hint={waiting}
          icon={ClockIcon}
          tone={orders.lateToPrepare ? "warning" : "neutral"}
        >
          <Link
            className={ROW_LINK}
            search={{ locationId: ALL_LOCATIONS, shipping: "PENDING" }}
            to="/orders"
          >
            {m.home_to_prepare()}
          </Link>
        </Attention>
        <Attention
          count={orders.toShip}
          hint={m.orders_in_transit({ count: formatCount(orders.inTransit) })}
          icon={TruckIcon}
        >
          <Link
            className={ROW_LINK}
            search={{ locationId: ALL_LOCATIONS, shipping: "PREPARED" }}
            to="/orders"
          >
            {m.home_to_ship()}
          </Link>
        </Attention>
        {orders.toPickUp ? (
          <Attention
            count={orders.toPickUp}
            hint={m.home_to_pick_up_hint()}
            icon={StoreIcon}
          >
            <Link
              className={ROW_LINK}
              search={{
                delivery: "PICKUP",
                locationId: ALL_LOCATIONS,
                shipping: "PREPARED",
              }}
              to="/orders"
            >
              {m.home_to_pick_up()}
            </Link>
          </Attention>
        ) : null}
        <Attention
          count={orders.withdrawals}
          hint={m.home_withdrawals_hint()}
          icon={Undo2Icon}
          tone="warning"
        >
          <Link
            className={ROW_LINK}
            search={{ locationId: ALL_LOCATIONS, withdrawal: "OPEN" }}
            to="/orders"
          >
            {m.orders_withdrawals()}
          </Link>
        </Attention>
        <Attention
          count={stocks.state.low}
          hint={m.home_low_hint()}
          icon={TriangleAlertIcon}
          tone="warning"
        >
          <Link
            className={ROW_LINK}
            search={{ state: "low", sortBy: "level" }}
            to="/stocks"
          >
            {m.home_low()}
          </Link>
        </Attention>
        <Attention
          count={stocks.state.out}
          hint={m.home_out_hint()}
          icon={BanIcon}
          tone="destructive"
        >
          <Link className={ROW_LINK} search={{ state: "out" }} to="/stocks">
            {m.home_out()}
          </Link>
        </Attention>
      </ul>
    </Panel>
  );
}

function ViewAll() {
  return (
    <>
      {m.home_view_all()}
      <ArrowRightIcon aria-hidden="true" className="size-3" />
    </>
  );
}

function RecentOrders() {
  const { data, error } = useQuery(
    api.orders.get.live({ query: RECENT_ORDERS }),
  );
  return (
    <Panel
      action={
        <Link className={VIEW_ALL} to="/orders">
          <ViewAll />
        </Link>
      }
      title={m.home_recent()}
    >
      {data ? (
        <RecentOrderList orders={data} />
      ) : (
        <Pending failed={error && problemLines(error.value).join(" ")} />
      )}
    </Panel>
  );
}

function RecentOrderList({ orders }: { orders: OrderModel.orderResult[] }) {
  return orders.length ? (
    <Table>
      <TableBody>
        {orders.map((order) => (
          <OrderRow key={order.id} order={order}>
            <TableCell className="hidden sm:table-cell">
              <OrderBadges order={order} />
            </TableCell>
          </OrderRow>
        ))}
      </TableBody>
    </Table>
  ) : (
    <Quiet>{m.orders_none_yet()}</Quiet>
  );
}

function LowStock() {
  const { data, error } = useQuery(
    api.inventories.get.live({ query: LOW_STOCK }),
  );
  return (
    <Panel
      action={
        <Link
          className={VIEW_ALL}
          search={{ state: "low", sortBy: "level" }}
          to="/stocks"
        >
          <ViewAll />
        </Link>
      }
      title={m.home_low_title()}
    >
      {data ? (
        <LowStockList items={data} />
      ) : (
        <Pending failed={error && problemLines(error.value).join(" ")} />
      )}
    </Panel>
  );
}

function LowStockList({ items }: { items: InventoryModel.inventoryResult[] }) {
  return items.length ? (
    <ul className="divide-y">
      {items.map((stock) => {
        const { blocked, note } = stockAlert(stock);
        const threshold = blocked ? stock.maxPerUnit : stock.lowStockAt;
        return (
          <li className={`${ROW} py-2.5`} key={stock.id}>
            {stock.productImg ? (
              <img
                alt=""
                className="size-9 shrink-0 rounded-md object-cover"
                height={36}
                loading="lazy"
                src={stock.productImg}
                width={36}
              />
            ) : (
              <span className="bg-muted size-9 shrink-0 rounded-md" />
            )}
            <div className="grid min-w-0 flex-1 gap-1.5">
              <Link
                className={`truncate text-sm font-medium first-letter:uppercase ${ROW_LINK}`}
                search={{ state: "low", sortBy: "level", usedBy: stock.id }}
                to="/stocks"
              >
                {stock.name}
              </Link>
              <span
                aria-hidden="true"
                className="bg-muted h-1 overflow-hidden rounded-full"
              >
                <span
                  className="bg-warning block h-full rounded-full"
                  style={{
                    width: `${(stock.quantity / (threshold || 1)) * 100}%`,
                  }}
                />
              </span>
            </div>
            <span className="text-right text-xs whitespace-nowrap tabular-nums">
              <span className="text-warning block text-sm font-medium">
                {m.home_left({
                  quantity: formatStock(stock.quantity, stock.dimension),
                })}
              </span>
              <span className="text-muted-foreground">{note}</span>
            </span>
          </li>
        );
      })}
    </ul>
  ) : (
    <Quiet>{m.home_low_empty()}</Quiet>
  );
}

function Pending({ failed }: { failed: string | null | undefined }) {
  if (failed) {
    return <Quiet>{failed}</Quiet>;
  }
  return (
    <div aria-busy="true" className="grid gap-3 p-4">
      <span className="sr-only">{m.home_loading()}</span>
      {[0, 1, 2, 3, 4].map((row) => (
        <Skeleton className="h-9" key={row} />
      ))}
    </div>
  );
}

function Quiet({ children }: { children: ReactNode }) {
  return (
    <p className="text-muted-foreground px-4 py-10 text-center text-sm text-pretty">
      {children}
    </p>
  );
}
