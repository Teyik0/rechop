import * as OrderModel from "@spice-world/server/modules/orders/model";
import type * as UserModel from "@spice-world/server/modules/users/model";
import { Skeleton } from "@spice-world/ui/components/skeleton";
import {
  ToggleGroup,
  ToggleGroupItem,
} from "@spice-world/ui/components/toggle-group";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@spice-world/ui/components/tooltip";
import { useQuery } from "@teyik0/furin/client";
import { useState } from "react";

import { Panel } from "../../../components/panel";
import { Stats } from "../../../components/stats";
import { api } from "../../../lib/api";
import {
  changeOf,
  formatCount,
  formatDate,
  formatDay,
  formatPrice,
  formatPriceShort,
} from "../../../lib/format";

type Period = OrderModel.revenueQuery["period"];
export const PERIODS = Object.keys(OrderModel.REVENUE_DAYS) as Period[];

const sum = (values: number[]) => values.reduce((a, b) => a + b, 0);
const signed = (cents: number) =>
  `${cents < 0 ? "−" : "+"}${formatPrice(Math.abs(cents))}`;

export function Kpis({ users }: { users: UserModel.facets }) {
  const { data, error } = useQuery(
    api.orders.revenue.get.live({ query: { period: "30d" } }),
  );
  const counts = [users.all, users.withOrders, users.joinedLast30Days];
  if (!counts.every(Number.isFinite)) {
    throw new Error(
      `kpis: facets payload without counts: ${JSON.stringify(users)}`,
    );
  }
  if (error) {
    return (
      <p className="text-muted-foreground rounded-xl border px-4 py-6 text-center text-sm">
        {error.value.detail ?? error.value.title}
      </p>
    );
  }
  if (!data) {
    return <Skeleton className="h-[74px] rounded-xl" />;
  }
  const revenue = sum(data.days.map((day) => day.revenue));
  const orders = sum(data.days.map((day) => day.orders));
  const recent = data.days.slice(-14);
  return (
    <Stats
      items={[
        {
          label: "Revenue · 30 Days",
          value: formatPrice(revenue),
          ...changeOf(revenue, data.previousRevenue),
          trend: recent.map((day) => day.revenue),
        },
        {
          label: "Paid Orders · 30 Days",
          value: formatCount(orders),
          hint: orders
            ? `${formatPrice(Math.round(revenue / orders))} avg`
            : undefined,
          trend: recent.map((day) => day.orders),
        },
        {
          label: "New Customers · 30 Days",
          value: formatCount(users.joinedLast30Days),
          hint: `${formatCount(users.all)} total`,
        },
        {
          label: "Customers Who Ordered",
          value: formatCount(users.withOrders),
          hint: users.all
            ? `${Math.round((users.withOrders / users.all) * 100)} % of accounts`
            : undefined,
        },
      ]}
    />
  );
}

export function RevenuePanel() {
  const [period, setPeriod] = useState<Period>("30d");
  const { data, error } = useQuery(
    api.orders.revenue.get.live({ query: { period } }),
  );
  return (
    <Panel
      action={
        <>
          <span className="text-muted-foreground hidden text-xs sm:inline">
            Paid &amp; fulfilled orders
          </span>
          <ToggleGroup
            aria-label="Period"
            className="bg-muted ml-auto p-0.5"
            onValueChange={([value]) => {
              const next = PERIODS.find((p) => p === value);
              if (next) {
                setPeriod(next);
              }
            }}
            spacing={0.5}
            value={[period]}
          >
            {PERIODS.map((p) => (
              <ToggleGroupItem
                className="text-muted-foreground aria-pressed:bg-background aria-pressed:text-foreground h-6 px-2 text-xs uppercase aria-pressed:shadow-xs"
                key={p}
                value={p}
              >
                {p}
              </ToggleGroupItem>
            ))}
          </ToggleGroup>
        </>
      }
      title="Revenue"
    >
      <RevenueBody
        data={data}
        failed={error?.value.detail ?? error?.value.title}
      />
    </Panel>
  );
}

function RevenueBody({
  data,
  failed,
}: {
  data: OrderModel.revenue | undefined;
  failed: string | undefined;
}) {
  if (data) {
    return <RevenueChart {...data} />;
  }
  if (failed) {
    return (
      <p className="text-muted-foreground px-4 py-10 text-center text-sm">
        {failed}
      </p>
    );
  }
  return <Skeleton className="m-4 h-56" />;
}

const niceCeil = (value: number) => {
  const unit = 10 ** Math.floor(Math.log10(Math.max(value, 100)));
  return Math.ceil(value / unit) * unit || unit;
};

function RevenueChart({ days, previousRevenue }: OrderModel.revenue) {
  const total = sum(days.map((day) => day.revenue));
  const top = niceCeil(Math.max(...days.map((day) => day.revenue)));
  const every = days.length <= 7 ? 1 : Math.round(days.length / 4);
  const label = (i: number) => {
    if (i === days.length - 1) {
      return "Today";
    }
    return i % every === 0 && i < days.length - every / 2
      ? formatDay(days[i]?.date ?? "")
      : null;
  };
  const align = (i: number) => {
    if (i === 0) {
      return "justify-start";
    }
    return i === days.length - 1 ? "justify-end" : "justify-center";
  };

  return (
    <div className="flex flex-col gap-4 p-4">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-3xl font-semibold tracking-tight tabular-nums">
          {formatPrice(total)}
        </span>
        {previousRevenue ? (
          <span
            className={`text-xs ${total < previousRevenue ? "text-destructive" : "text-success"}`}
          >
            {signed(total - previousRevenue)} vs previous {days.length} days
          </span>
        ) : null}
      </p>
      <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-2">
        <div
          aria-hidden="true"
          className="text-muted-foreground relative h-56 text-right text-[11px] tabular-nums"
        >
          <span className="invisible block">{formatPriceShort(top)}</span>
          <span className="absolute top-0 right-0 -translate-y-1/2">
            {formatPriceShort(top)}
          </span>
          <span className="absolute top-1/2 right-0 -translate-y-1/2">
            {formatPriceShort(top / 2)}
          </span>
          <span className="absolute right-0 bottom-0 translate-y-1/2">0</span>
        </div>
        <div
          aria-label={`Daily revenue over the last ${days.length} days, ${formatPrice(total)} in total`}
          className={`flex h-56 items-end border-b bg-[linear-gradient(var(--color-border)_1px,transparent_1px)] bg-size-[100%_50%] [&:hover>*>*]:opacity-40 [&>*:hover>*]:opacity-100! ${days.length > 30 ? "gap-px" : "gap-1"}`}
          role="img"
        >
          {days.map(({ date, revenue, orders }) => (
            <Tooltip key={formatDate(date)}>
              <TooltipTrigger
                delay={0}
                render={<div className="flex h-full flex-1 items-end" />}
              >
                <div
                  className="bg-chart-1 w-full rounded-t-[3px] transition-opacity"
                  style={{ height: `${(revenue / top) * 100}%` }}
                />
              </TooltipTrigger>
              <TooltipContent className="flex-col items-start gap-0">
                <span className="opacity-70">{formatDate(date)}</span>
                <span className="font-semibold tabular-nums">
                  {formatPrice(revenue)} ·{" "}
                  {orders === 1 ? "1 order" : `${formatCount(orders)} orders`}
                </span>
              </TooltipContent>
            </Tooltip>
          ))}
        </div>
        <div className="sr-only">
          <table>
            <caption>Daily revenue</caption>
            <tbody>
              {days.map(({ date, revenue, orders }) => (
                <tr key={formatDate(date)}>
                  <th scope="row">{formatDate(date)}</th>
                  <td>{formatPrice(revenue)}</td>
                  <td>
                    {orders === 1 ? "1 order" : `${formatCount(orders)} orders`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        <div
          aria-hidden="true"
          className={`text-muted-foreground col-start-2 mt-1.5 flex text-[11px] whitespace-nowrap ${days.length > 30 ? "gap-px" : "gap-1"}`}
        >
          {days.map(({ date }, i) => (
            <span className={`flex flex-1 ${align(i)}`} key={formatDate(date)}>
              {label(i)}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}
