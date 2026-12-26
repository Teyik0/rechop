import type * as InventoryModel from "@rechop/server/modules/inventories/model";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import { paysFrenchVat } from "@rechop/server/modules/orders/vat-area";
import { Button } from "@rechop/ui/components/button";
import { Skeleton } from "@rechop/ui/components/skeleton";
import { Table, TableBody, TableCell } from "@rechop/ui/components/table";
import { Await, defer, defineRoute } from "@teyik0/furin";
import { useQuery } from "@teyik0/furin/client";
import { Link } from "@teyik0/furin/link";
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

import { Page } from "../../components/page";
import { Panel } from "../../components/panel";
import { ROW_LINK } from "../../components/row-link";
import { api } from "../../lib/api";
import {
  formatAgo,
  formatCount,
  formatStock,
  stockAlert,
} from "../../lib/format";
import { EuSales } from "./components/eu-sales";
import type { setupState } from "./components/open-your-store";
import { OpenYourStore, setupDone } from "./components/open-your-store";
import type { revenueByPeriod } from "./components/revenue";
import { Kpis, PERIODS, RevenuePanel } from "./components/revenue";
import {
  GREETINGS,
  hourIn,
  ICON_TONE,
  LOW_STOCK,
  RECENT_ORDERS,
  ROW,
  today,
  VIEW_ALL,
} from "./constants";
import { OrderRow } from "./orders/components/order-row";
import { OrderBadges } from "./orders/components/order-status";
import { ALL_LOCATIONS } from "./orders/constants";

export const route = defineRoute("/(dashboard)/")
  .config({ mode: "ssr" })
  .loader(({ headers: { cookie } }) => {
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
      const [stores, locations, products, payments, seller, texts] =
        await Promise.all([
          api.stores.get({ headers: { cookie } }),
          api.locations.get({ headers: { cookie } }),
          api.products.count.get({ query: {}, headers: { cookie } }),
          api["payment-account"].get({ headers: { cookie } }),
          api.seller.get({ headers: { cookie } }),
          api["legal-texts"].get({ headers: { cookie } }),
        ]);
      if (stores.error) {
        throw stores.error;
      }
      if (locations.error) {
        throw locations.error;
      }
      const exempt = seller.data?.vatExempt ?? true;
      const uncomputed = new Set(
        locations.data.flatMap(({ address, id }) =>
          exempt || !address || paysFrenchVat(address) ? [] : [id],
        ),
      );
      const collected = new Set(
        locations.data.flatMap(({ id, pickup }) =>
          pickup && !uncomputed.has(id) ? [id] : [],
        ),
      );
      if (products.error) {
        throw products.error;
      }
      if (texts.error) {
        throw texts.error;
      }
      const hasProduct = products.data > 0;
      const cheapest = hasProduct
        ? await Promise.all(
            stores.data.map(({ id, locales }) =>
              api.products.get({
                query: {
                  locale: locales[0]?.code ?? "en",
                  storeId: id,
                  sortBy: "priceMin",
                  take: 1,
                },
                headers: { cookie },
              }),
            ),
          )
        : [];
      return {
        hasProduct,
        identified:
          exempt || !seller.data
            ? Boolean(seller.data)
            : paysFrenchVat({ ...seller.data.address, country: "FR" }),
        paid: payments.data?.status === "ACTIVE",
        priced: cheapest.some(
          ({ data }) => typeof data?.[0]?.priceMin === "number",
        ),
        missingTexts: texts.data.missing,
        delivers: stores.data.some(
          ({ locations: sold, shipping }) =>
            (shipping.length > 0 && !sold.some((id) => uncomputed.has(id))) ||
            sold.some((id) => collected.has(id)),
        ),
      };
    })();

    return defer({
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
  .head(() => ({ meta: [{ title: "Dashboard — Rechop" }] }))
  .page(
    ({
      euSales,
      lowStock,
      orders,
      recentOrders,
      revenue,
      setup,
      stocks,
      user,
      customers,
    }) => (
      <Page title="Dashboard">
        <Greeting name={user.name} orders={orders} />

        <Await errorElement={null} fallback={null} resolve={setup}>
          {(state) => (setupDone(state) ? null : <OpenYourStore {...state} />)}
        </Await>
        <Await errorElement={null} fallback={null} resolve={euSales}>
          {(sales) => <EuSales {...sales} />}
        </Await>

        <Await
          errorElement={<Quiet>We couldn’t load the numbers.</Quiet>}
          fallback={<Skeleton className="h-[74px] rounded-xl" />}
          resolve={revenue}
        >
          {(periods) => (
            <Await
              errorElement={<Quiet>We couldn’t load the numbers.</Quiet>}
              fallback={<Skeleton className="h-[74px] rounded-xl" />}
              resolve={customers}
            >
              {(facets) => <Kpis customers={facets} revenue={periods["30d"]} />}
            </Await>
          )}
        </Await>

        <div className="grid gap-6 @4xl/main:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
          <Await
            errorElement={<Quiet>We couldn’t load the revenue.</Quiet>}
            fallback={<Skeleton className="h-96 rounded-xl" />}
            resolve={revenue}
          >
            {(periods) => <RevenuePanel revenue={periods} />}
          </Await>
          <Await
            errorElement={<Quiet>We couldn’t load what needs attention.</Quiet>}
            fallback={<Skeleton className="h-96 rounded-xl" />}
            resolve={orders}
          >
            {(ordersFacets) => (
              <Await
                errorElement={
                  <Quiet>We couldn’t load what needs attention.</Quiet>
                }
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
  const [, greeting] = GREETINGS.find(([from]) => hour >= from) ?? [];
  return (
    <header className="flex flex-wrap items-end justify-between gap-4">
      <div className="flex flex-col gap-1">
        <h1
          className="text-2xl font-semibold tracking-tight text-balance"
          suppressHydrationWarning
        >
          {greeting}, {name}
        </h1>
        <p
          className="text-muted-foreground text-sm text-pretty"
          suppressHydrationWarning
        >
          {today.format(now)} ·{" "}
          <Await
            errorElement={null}
            fallback={
              <span className="bg-muted inline-block h-3.5 w-52 animate-pulse rounded-md align-middle" />
            }
            resolve={orders}
          >
            {({ toPrepare }) =>
              toPrepare
                ? `${formatCount(toPrepare)} ${toPrepare === 1 ? "order is" : "orders are"} waiting to be prepared.`
                : "Every paid order is prepared."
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
          View Orders
        </Button>
        <Button nativeButton={false} render={<Link to="/products/new" />}>
          <PlusIcon data-icon="inline-start" />
          New Product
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
  const inTime = oldest ? `Oldest ${formatAgo(oldest)}` : "All caught up";
  const waiting = orders.lateToPrepare
    ? `${formatCount(orders.lateToPrepare)} late`
    : inTime;
  return (
    <Panel title="Needs Attention">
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
            To prepare
          </Link>
        </Attention>
        <Attention
          count={orders.toShip}
          hint={`${formatCount(orders.inTransit)} in transit`}
          icon={TruckIcon}
        >
          <Link
            className={ROW_LINK}
            search={{ locationId: ALL_LOCATIONS, shipping: "PREPARED" }}
            to="/orders"
          >
            To ship
          </Link>
        </Attention>
        {orders.toPickUp ? (
          <Attention
            count={orders.toPickUp}
            hint="Ready, waiting for their customer"
            icon={StoreIcon}
          >
            <Link
              className={ROW_LINK}
              search={{
                delivery: ["PICKUP"],
                locationId: ALL_LOCATIONS,
                shipping: "PREPARED",
              }}
              to="/orders"
            >
              To pick up
            </Link>
          </Attention>
        ) : null}
        <Attention
          count={orders.withdrawals}
          hint="To refund within 14 days"
          icon={Undo2Icon}
          tone="warning"
        >
          <Link
            className={ROW_LINK}
            search={{ locationId: ALL_LOCATIONS, withdrawal: "OPEN" }}
            to="/orders"
          >
            Withdrawals
          </Link>
        </Attention>
        <Attention
          count={stocks.state.low}
          hint="At or below their alert level"
          icon={TriangleAlertIcon}
          tone="warning"
        >
          <Link
            className={ROW_LINK}
            search={{ state: "low", sortBy: "level" }}
            to="/stocks"
          >
            Low stock
          </Link>
        </Attention>
        <Attention
          count={stocks.state.out}
          hint="Nothing left to sell"
          icon={BanIcon}
          tone="destructive"
        >
          <Link className={ROW_LINK} search={{ state: "out" }} to="/stocks">
            Out of stock
          </Link>
        </Attention>
      </ul>
    </Panel>
  );
}

function ViewAll() {
  return (
    <>
      View all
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
      title="Recent Orders"
    >
      {data ? (
        <RecentOrderList orders={data} />
      ) : (
        <Pending failed={error?.value.detail ?? error?.value.title} />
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
    <Quiet>Orders appear here once customers pay.</Quiet>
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
      title="Low Stock"
    >
      {data ? (
        <LowStockList items={data} />
      ) : (
        <Pending failed={error?.value.detail ?? error?.value.title} />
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
                {formatStock(stock.quantity, stock.dimension)} left
              </span>
              <span className="text-muted-foreground">{note}</span>
            </span>
          </li>
        );
      })}
    </ul>
  ) : (
    <Quiet>No low stocks right now.</Quiet>
  );
}

function Pending({ failed }: { failed: string | undefined }) {
  if (failed) {
    return <Quiet>{failed}</Quiet>;
  }
  return (
    <div aria-busy="true" className="grid gap-3 p-4">
      <span className="sr-only">Loading</span>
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
