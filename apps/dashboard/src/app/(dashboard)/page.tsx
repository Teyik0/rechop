import type * as OrderModel from "@spice-world/server/modules/orders/model";
import { SHOP_TIME_ZONE } from "@spice-world/server/modules/orders/model";
import type * as ProductModel from "@spice-world/server/modules/products/model";
import { adminView } from "@spice-world/server/modules/products/model";
import { Button } from "@spice-world/ui/components/button";
import { Skeleton } from "@spice-world/ui/components/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableRow,
} from "@spice-world/ui/components/table";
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
import { Suspense } from "react";

import { Page } from "../../components/page";
import { Panel } from "../../components/panel";
import { api } from "../../lib/api";
import {
  formatAgo,
  formatCount,
  formatPrice,
  formatStock,
} from "../../lib/format";
import { Kpis, PERIODS, RevenuePanel } from "./components/revenue";
import { isOverdue, OrderStatusBadge } from "./orders/components/order-status";

const RECENT_ORDERS = { page: 1, limit: 5 };
const LOW_STOCK = {
  stock: "low",
  sortBy: "level",
  sortDir: "asc",
  take: 5,
} satisfies ProductModel.getQuery;

export const route = defineRoute("/(dashboard)/")
  .config({ mode: "ssr" })
  .loader(async ({ headers: { cookie } }) => {
    const [orders, products] = await Promise.all([
      api.orders.facets.get({ query: {}, headers: { cookie } }),
      api.products.facets.get({ query: {}, headers: { cookie } }),
    ]);
    if (orders.error) {
      throw orders.error;
    }
    if (products.error) {
      throw products.error;
    }

    const stats = (async () => {
      const [users, ...revenue] = await Promise.all([
        api.users.facets.get({ query: {}, headers: { cookie } }),
        ...PERIODS.map((period) =>
          api.orders.revenue.get.live({
            query: { period },
            headers: { cookie },
          }),
        ),
      ]);
      if (users.error) {
        throw users.error;
      }
      for (const { error } of revenue) {
        if (error) {
          throw error;
        }
      }
      return users.data;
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
        query: LOW_STOCK,
        headers: { cookie },
      });
      if (error) {
        throw error;
      }
    })();

    return defer({
      orders: orders.data,
      products: products.data,
      stats,
      recentOrders,
      lowStock,
    });
  })
  .head(() => ({ meta: [{ title: "Dashboard — Spice World" }] }))
  .page(({ lowStock, orders, products, recentOrders, stats, user }) => (
    <Page title="Dashboard">
      <Greeting name={user.name} toFulfil={orders.toFulfil} />

      <Suspense fallback={<Skeleton className="h-[74px] rounded-xl" />}>
        <Await resolve={stats}>{(users) => <Kpis users={users} />}</Await>
      </Suspense>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Suspense fallback={<Skeleton className="h-96 rounded-xl" />}>
          <Await resolve={stats}>{() => <RevenuePanel />}</Await>
        </Suspense>
        <NeedsAttention orders={orders} products={products} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]">
        <Suspense fallback={<Skeleton className="h-80 rounded-xl" />}>
          <Await resolve={recentOrders}>{() => <RecentOrders />}</Await>
        </Suspense>
        <Suspense fallback={<Skeleton className="h-80 rounded-xl" />}>
          <Await resolve={lowStock}>{() => <LowStock />}</Await>
        </Suspense>
      </div>
    </Page>
  ));

const hourIn = new Intl.DateTimeFormat("en-US", {
  hour: "numeric",
  hourCycle: "h23",
  timeZone: SHOP_TIME_ZONE,
});
const today = new Intl.DateTimeFormat("en-US", {
  weekday: "long",
  month: "long",
  day: "numeric",
  timeZone: SHOP_TIME_ZONE,
});
const GREETINGS = [
  [18, "Good evening"],
  [12, "Good afternoon"],
  [0, "Good morning"],
] as const;

function Greeting({ name, toFulfil }: { name: string; toFulfil: number }) {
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
          {toFulfil
            ? `${formatCount(toFulfil)} ${toFulfil === 1 ? "order is" : "orders are"} waiting to be fulfilled.`
            : "Every paid order is fulfilled."}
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

const ROW =
  "hover:bg-primary/5 has-[a:focus-visible]:bg-primary/5 relative flex items-center gap-3 px-4";
const ROW_LINK =
  "after:absolute after:inset-0 hover:underline focus-visible:underline focus-visible:outline-none";
const ICON_TONE = {
  neutral: "bg-muted text-muted-foreground",
  warning: "bg-warning/10 text-warning dark:bg-warning/20",
  destructive: "bg-destructive/10 text-destructive dark:bg-destructive/20",
};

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
          <Link className={ROW_LINK} search={{ status: "PAID" }} to="/orders">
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
            search={{ status: "FULFILLED", shippingStatus: "PENDING" }}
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
            search={{ status: "PENDING" }}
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
  const { data } = useQuery(api.orders.get.live({ query: RECENT_ORDERS }));
  return (
    <Panel action={<ViewAll to="/orders" />} title="Recent Orders">
      {data?.items.length ? (
        <Table>
          <TableBody>
            {data.items.map((order) => (
              <TableRow
                className="hover:bg-primary/5 has-[a:focus-visible]:bg-primary/5 relative"
                key={order.id}
              >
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
                  <span className="block truncate">{order.user.name}</span>
                  <span className="text-muted-foreground block truncate text-xs">
                    {order.user.email}
                  </span>
                </TableCell>
                <TableCell className="hidden sm:table-cell">
                  <OrderStatusBadge status={order.status} />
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
      ) : (
        <Quiet>Orders appear here once customers check out.</Quiet>
      )}
    </Panel>
  );
}

type Level = NonNullable<ProductModel.productListItem["lowestStock"]>;
const NO_STOCK: Level = { quantity: 0, lowStockAt: 0 };
const levelOf = ({ quantity, lowStockAt }: Level) =>
  lowStockAt ? Math.min(100, (quantity / lowStockAt) * 100) : 0;

function LowStock() {
  const { data } = useQuery(api.products.get.live({ query: LOW_STOCK }));
  const items = (data ?? []).map(adminView);
  return (
    <Panel action={<ViewAll to="/products" />} title="Low Stock">
      {items.length ? (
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
                    style={{ width: `${levelOf(stock ?? NO_STOCK)}%` }}
                  />
                </span>
              </div>
              <span className="text-right text-xs whitespace-nowrap tabular-nums">
                <span className="text-warning block text-sm font-medium">
                  {formatStock(stock?.quantity ?? 0, product.stockDimension)}{" "}
                  left
                </span>
                <span className="text-muted-foreground">
                  {product.stockMode === "VARIANT" && product.variantCount > 1
                    ? "lowest variant · "
                    : ""}
                  alert at{" "}
                  {formatStock(stock?.lowStockAt ?? 0, product.stockDimension)}
                </span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <Quiet>Every product is above its alert level.</Quiet>
      )}
    </Panel>
  );
}

function Quiet({ children }: { children: ReactNode }) {
  return (
    <p className="text-muted-foreground px-4 py-10 text-center text-sm text-pretty">
      {children}
    </p>
  );
}
