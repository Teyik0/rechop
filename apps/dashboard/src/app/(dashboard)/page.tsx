import type * as OrderModel from "@spice-world/server/modules/orders/model";
import type * as ProductModel from "@spice-world/server/modules/products/model";
import { adminView } from "@spice-world/server/modules/products/model";
import { Button } from "@spice-world/ui/components/button";
import { Skeleton } from "@spice-world/ui/components/skeleton";
import { Table, TableBody, TableCell } from "@spice-world/ui/components/table";
import { Await, defer, defineRoute } from "@teyik0/furin";
import { useQuery } from "@teyik0/furin/client";
import { Link } from "@teyik0/furin/link";
import type { LucideIcon } from "lucide-react";
import {
  ArrowRightIcon,
  BanIcon,
  ChevronRightIcon,
  ClockIcon,
  CreditCardIcon,
  PlusIcon,
  TriangleAlertIcon,
  TruckIcon,
} from "lucide-react";
import type { ReactNode } from "react";

import { Page } from "../../components/page";
import { Panel } from "../../components/panel";
import { ROW_LINK } from "../../components/row-link";
import { api } from "../../lib/api";
import { formatAgo, formatCount, formatStock } from "../../lib/format";
import { useLocales } from "../../lib/locales";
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
} from "./constants";
import { OrderRow } from "./orders/components/order-row";
import { isOverdue, OrderStatusBadge } from "./orders/components/order-status";

export const route = defineRoute("/(dashboard)/")
  .config({ mode: "ssr" })
  .loader(({ headers: { cookie }, locale: defaultLocale }) => {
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
    const products = (async () => {
      const { data, error } = await api.products.facets.get.live({
        query: { locale: await defaultLocale },
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
      return data;
    })();
    const users = (async () => {
      const { data, error } = await api.users.facets.get({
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
      const { error } = await api.orders.get.live({
        query: RECENT_ORDERS,
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
    })();
    const lowStock = (async () => {
      const { error } = await api.products.get.live({
        query: { ...LOW_STOCK, locale: await defaultLocale },
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
    })();

    return defer({
      orders,
      products,
      users,
      revenue,
      recentOrders,
      lowStock,
    });
  })
  .head(() => ({ meta: [{ title: "Dashboard — Spice World" }] }))
  .page(
    ({ lowStock, orders, products, recentOrders, revenue, user, users }) => (
      <Page title="Dashboard">
        <Greeting name={user.name} orders={orders} />

        <Await
          errorElement={<Quiet>We couldn’t load the numbers.</Quiet>}
          fallback={<Skeleton className="h-[74px] rounded-xl" />}
          resolve={revenue}
        >
          {(periods) => (
            <Await
              errorElement={<Quiet>We couldn’t load the numbers.</Quiet>}
              fallback={<Skeleton className="h-[74px] rounded-xl" />}
              resolve={users}
            >
              {(facets) => <Kpis revenue={periods["30d"]} users={facets} />}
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
                resolve={products}
              >
                {(productsFacets) => (
                  <NeedsAttention
                    orders={ordersFacets}
                    products={productsFacets}
                  />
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
            {({ toFulfil }) =>
              toFulfil
                ? `${formatCount(toFulfil)} ${toFulfil === 1 ? "order is" : "orders are"} waiting to be fulfilled.`
                : "Every paid order is fulfilled."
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
  products,
}: {
  orders: OrderModel.facets;
  products: ProductModel.facets;
}) {
  const oldest = orders.oldestToFulfil;
  return (
    <Panel title="Needs Attention">
      <ul className="divide-y">
        <Attention
          count={orders.toFulfil}
          hint={oldest ? `Oldest ${formatAgo(oldest)}` : "All caught up"}
          icon={ClockIcon}
          tone={isOverdue(oldest) ? "warning" : "neutral"}
        >
          <Link className={ROW_LINK} search={{ status: ["PAID"] }} to="/orders">
            To fulfil
          </Link>
        </Attention>
        <Attention
          count={orders.toShip}
          hint={`${formatCount(orders.inTransit)} in transit`}
          icon={TruckIcon}
        >
          <Link
            className={ROW_LINK}
            search={{ status: ["FULFILLED"], shipping: ["PENDING"] }}
            to="/orders"
          >
            To ship
          </Link>
        </Attention>
        <Attention
          count={orders.status.PENDING}
          hint="Checkout not completed"
          icon={CreditCardIcon}
        >
          <Link
            className={ROW_LINK}
            search={{ status: ["PENDING"] }}
            to="/orders"
          >
            Awaiting payment
          </Link>
        </Attention>
        <Attention
          count={products.stock.low}
          hint="At or below their alert level"
          icon={TriangleAlertIcon}
          tone="warning"
        >
          <Link className={ROW_LINK} search={{ stock: "low" }} to="/products">
            Low stock
          </Link>
        </Attention>
        <Attention
          count={products.stock.out}
          hint="Nothing left to sell"
          icon={BanIcon}
          tone="destructive"
        >
          <Link className={ROW_LINK} search={{ stock: "out" }} to="/products">
            Out of stock
          </Link>
        </Attention>
      </ul>
    </Panel>
  );
}

function ViewAll({ to }: { to: "/orders" | "/products" }) {
  return (
    <Link
      className="text-muted-foreground hover:text-foreground focus-visible:text-foreground ml-auto inline-flex items-center gap-1 text-xs focus-visible:underline focus-visible:outline-none"
      search={to === "/products" ? { stock: "low" } : {}}
      to={to}
    >
      View all
      <ArrowRightIcon aria-hidden="true" className="size-3" />
    </Link>
  );
}

function RecentOrders() {
  const { data, error } = useQuery(
    api.orders.get.live({ query: RECENT_ORDERS }),
  );
  return (
    <Panel action={<ViewAll to="/orders" />} title="Recent Orders">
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
              <OrderStatusBadge status={order.status} />
            </TableCell>
          </OrderRow>
        ))}
      </TableBody>
    </Table>
  ) : (
    <Quiet>Orders appear here once customers check out.</Quiet>
  );
}

type Level = NonNullable<ProductModel.productListItem["lowestStock"]>;
const levelOf = ({ available, lowStockAt }: Level) =>
  lowStockAt ? Math.min(100, (available / lowStockAt) * 100) : 0;

function LowStock() {
  const { locale } = useLocales();
  const { data, error } = useQuery(
    api.products.get.live({ query: { ...LOW_STOCK, locale } }),
  );
  return (
    <Panel action={<ViewAll to="/products" />} title="Low Stock">
      {data ? (
        <LowStockList items={data.map(adminView)} />
      ) : (
        <Pending failed={error?.value.detail ?? error?.value.title} />
      )}
    </Panel>
  );
}

function LowStockList({ items }: { items: ProductModel.productListItem[] }) {
  return items.length ? (
    <ul className="divide-y">
      {items.map(({ lowestStock: stock, ...product }) => (
        <li className={`${ROW} py-2.5`} key={product.id}>
          {product.img ? (
            <img
              alt=""
              className="size-9 shrink-0 rounded-md object-cover"
              height={36}
              loading="lazy"
              src={product.img}
              width={36}
            />
          ) : (
            <span className="bg-muted size-9 shrink-0 rounded-md" />
          )}
          <div className="grid min-w-0 flex-1 gap-1.5">
            <Link
              className={`truncate text-sm font-medium ${ROW_LINK}`}
              params={{ slug: product.slug }}
              to="/products/:slug"
            >
              {product.name}
            </Link>
            <span
              aria-hidden="true"
              className="bg-muted h-1 overflow-hidden rounded-full"
            >
              <span
                className="bg-warning block h-full rounded-full"
                style={{ width: `${stock ? levelOf(stock) : 0}%` }}
              />
            </span>
          </div>
          {stock ? (
            <span className="text-right text-xs whitespace-nowrap tabular-nums">
              <span className="text-warning block text-sm font-medium">
                {formatStock(stock.available, stock.dimension)} left
              </span>
              <span className="text-muted-foreground">
                {product.stockCount > 1 ? "lowest stock · " : ""}
                alert at {formatStock(stock.lowStockAt, stock.dimension)}
              </span>
            </span>
          ) : null}
        </li>
      ))}
    </ul>
  ) : (
    <Quiet>Every product is above its alert level.</Quiet>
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
