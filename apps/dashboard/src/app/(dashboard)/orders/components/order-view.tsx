import * as OrderModel from "@rechop/server/modules/orders/model";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@rechop/ui/components/alert-dialog";
import { Button } from "@rechop/ui/components/button";
import {
  Card,
  CardAction,
  CardContent,
  CardHeader,
  CardTitle,
} from "@rechop/ui/components/card";
import { Link } from "@teyik0/furin/link";
import { CheckIcon, ExternalLinkIcon, XIcon } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";

import { ROW_LINK } from "../../../../components/row-link";
import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import {
  formatCount,
  formatDateTime,
  formatPrice,
} from "../../../../lib/format";
import { SHIPPING_STATUSES } from "../constants";
import { Copyable } from "./copyable";
import type { Refusal } from "./move-parcel";
import { Parcels } from "./order-parcels";
import { OrderStatusBadge, ShippingState } from "./order-status";

type Order = OrderModel.orderResult;

const regions = new Intl.DisplayNames(["en"], { type: "region" });
const COUNTRY_CODE = /^[A-Z]{2}$/u;
const countryName = (code: string) =>
  COUNTRY_CODE.test(code) ? regions.of(code) : code;

const lastChange = ({ fulfillments, updatedAt }: Order) =>
  Math.max(
    ...[updatedAt, ...fulfillments.map((parcel) => parcel.updatedAt)].map(
      (date) => new Date(date).getTime(),
    ),
  );

const aboutOf = ({ fulfillments, number }: Order, fulfillmentId: string) =>
  fulfillments.length > 1
    ? `Parcel ${fulfillments.findIndex(({ id }) => id === fulfillmentId) + 1} of order #${number}`
    : `Order #${number}`;

function useLatestOrder(initial: Order) {
  const [order, setOrder] = useState(initial);
  const [loaded, setLoaded] = useState(initial);
  if (initial !== loaded) {
    setLoaded(initial);
    if (lastChange(initial) >= lastChange(order)) {
      setOrder(initial);
    }
  }
  return [order, setOrder] as const;
}

export function OrderView({ initial }: { initial: Order }) {
  const [order, setOrder] = useLatestOrder(initial);
  const [pending, startTransition] = useTransition();
  const next = OrderModel.NEXT_STATUSES[order.status];

  const updateStatus = (
    status: OrderModel.updateStatusBody["status"],
    done: string,
  ) =>
    startTransition(async () => {
      const { data, error } = await api
        .orders({ id: order.id })
        .status.patch({ status });
      if (error) {
        toastProblem(error.value);
        return;
      }
      setOrder(data);
      toast.success(done);
    });

  const refused = ({ status, value }: Refusal) => {
    if (status === 404) {
      toast.error(
        "This parcel has changed since you opened it. Here is the order now.",
      );
    } else {
      toastProblem(value);
    }
    startTransition(async () => {
      const { data } = await api.orders({ id: order.id }).get();
      if (data) {
        setOrder(data);
      }
    });
  };

  const advance = (
    fulfillmentId: string,
    body: OrderModel.fulfillmentStep,
    done: string,
  ) =>
    startTransition(async () => {
      const { data, error } = await api
        .orders({ id: order.id })
        .fulfillments({ fulfillmentId })
        .patch(body);
      if (error) {
        refused(error);
        return;
      }
      setOrder(data);
      toast.success(`${aboutOf(data, fulfillmentId)} ${done}`);
    });

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-mono text-2xl font-semibold tracking-tight tabular-nums">
              #{order.number}
            </h1>
            <OrderStatusBadge status={order.status} />
            {order.shipping ? <ShippingState {...order} /> : null}
          </div>
          <p className="text-muted-foreground text-sm">
            {order.paidAt ? (
              <>
                Paid{" "}
                <time
                  dateTime={new Date(order.paidAt).toISOString()}
                  suppressHydrationWarning
                >
                  {formatDateTime(order.paidAt)}
                </time>{" "}
                ·{" "}
              </>
            ) : null}
            <span className="tabular-nums">
              {formatPrice(order.totalAmount, order.currency)}
            </span>
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {next.includes("CANCELLED") ? (
            <Confirm
              action="Cancel order"
              description="The Stripe checkout closes and the reserved stock goes back on sale."
              disabled={pending}
              onConfirm={() =>
                updateStatus("CANCELLED", `Order #${order.number} cancelled.`)
              }
              title={`Cancel order #${order.number}?`}
            />
          ) : null}
          {next.includes("REFUNDED") ? (
            <Confirm
              action="Refund"
              description={`Stripe refunds ${formatPrice(order.totalAmount, order.currency)} to ${order.user.name || "the customer"}. Parcels not shipped yet are cancelled and their items go back on sale. This can’t be undone.`}
              disabled={pending}
              onConfirm={() =>
                updateStatus("REFUNDED", `Order #${order.number} refunded.`)
              }
              title={`Refund order #${order.number}?`}
            />
          ) : null}
        </div>
      </header>

      <Progress order={order} />

      <div className="grid grid-cols-1 items-start gap-6 @3xl/main:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="flex flex-col gap-6">
          {order.status === "CANCELLED" ? null : (
            <Parcels
              onAdvance={advance}
              onMoved={setOrder}
              onRefused={refused}
              order={order}
              pending={pending}
            />
          )}
          <Items order={order} />
        </div>
        <aside className="flex flex-col gap-4">
          <Card size="sm">
            <CardHeader>
              <CardTitle>Customer</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-col gap-1">
              <span className="font-medium">{order.user.name}</span>
              {order.user.email ? (
                <Copyable value={order.user.email}>
                  <a
                    className="truncate underline decoration-current/30 underline-offset-3 hover:decoration-current"
                    href={`mailto:${order.user.email}`}
                  >
                    {order.user.email}
                  </a>
                </Copyable>
              ) : null}
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader>
              <CardTitle>Ship To</CardTitle>
            </CardHeader>
            <CardContent>
              {order.shippingAddress ? (
                <address className="leading-relaxed not-italic">
                  {order.shippingAddress.name}
                  <br />
                  {order.shippingAddress.line1}
                  {order.shippingAddress.line2 ? (
                    <>
                      <br />
                      {order.shippingAddress.line2}
                    </>
                  ) : null}
                  <br />
                  {order.shippingAddress.postalCode}{" "}
                  {order.shippingAddress.city}
                  <br />
                  <span className="text-muted-foreground">
                    {countryName(order.shippingAddress.country)}
                  </span>
                </address>
              ) : (
                <span className="text-muted-foreground">No address</span>
              )}
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader>
              <CardTitle>Payment</CardTitle>
            </CardHeader>
            <CardContent>
              {order.stripePaymentIntentId ? (
                <a
                  className="inline-flex max-w-full items-center gap-1.5 font-mono text-xs underline decoration-current/30 underline-offset-3 hover:decoration-current"
                  href={`https://dashboard.stripe.com/payments/${order.stripePaymentIntentId}`}
                  rel="noreferrer"
                  target="_blank"
                >
                  <span className="truncate">
                    {order.stripePaymentIntentId}
                  </span>
                  <ExternalLinkIcon className="size-3.5 shrink-0" />
                </a>
              ) : (
                <span className="text-muted-foreground">
                  {order.status === "PENDING"
                    ? "Awaiting payment on Stripe."
                    : "No Stripe payment."}
                </span>
              )}
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}

const STEP = {
  done: "border-primary bg-primary text-primary-foreground",
  current: "border-primary bg-card ring-4 ring-primary/20",
  todo: "border-border bg-card",
  closed: "border-muted-foreground bg-muted-foreground text-background",
  refunded: "border-destructive bg-destructive text-white",
} as const;

const PARCEL_STEPS = [
  { name: "Prepared", status: "PREPARED", date: "preparedAt" },
  { name: "Shipped", status: "SHIPPED", date: "shippedAt" },
  { name: "Delivered", status: "DELIVERED", date: "deliveredAt" },
] as const;

interface Step {
  at: Date | null;
  hint?: string;
  name: string;
  state: keyof typeof STEP;
}

const latest = (dates: Date[]) =>
  new Date(Math.max(...dates.map((date) => new Date(date).getTime())));

type ActiveParcel = Order["fulfillments"][number] & {
  status: OrderModel.ShippingStatus;
};

const stepsOf = (order: Order): Step[] => {
  if (order.status === "PENDING") {
    return [
      { name: "Awaiting Payment", at: order.createdAt, state: "current" },
      ...PARCEL_STEPS.map(({ name }): Step => ({
        name,
        at: null,
        state: "todo",
      })),
    ];
  }
  if (order.status === "CANCELLED") {
    return [{ name: "Not Paid", at: order.closedAt, state: "closed" }];
  }
  const refunded = order.status === "REFUNDED";
  const parcels = order.fulfillments.filter(
    (parcel): parcel is ActiveParcel => parcel.status !== "CANCELLED",
  );
  const reached = PARCEL_STEPS.map(({ date, name, status }) => {
    const there = parcels.filter(
      (parcel) =>
        SHIPPING_STATUSES.indexOf(parcel.status) >=
        SHIPPING_STATUSES.indexOf(status),
    );
    const done = parcels.length > 0 && there.length === parcels.length;
    const dates = there.flatMap((parcel) => parcel[date] ?? []);
    return {
      name,
      done,
      at: done && dates.length ? latest(dates) : null,
      hint: there.length ? `${there.length} of ${parcels.length}` : undefined,
    };
  }).filter(({ done }) => done || !refunded);
  const current = reached.findIndex(({ done }) => !done);
  return [
    { name: "Paid", at: order.paidAt, state: "done" },
    ...reached.map(({ done, ...step }, index): Step => {
      if (done) {
        return { ...step, state: "done" };
      }
      return { ...step, state: index === current ? "current" : "todo" };
    }),
    ...(refunded
      ? [{ name: "Refunded", at: order.closedAt, state: "refunded" } as const]
      : []),
  ];
};

function Progress({ order }: { order: Order }) {
  const steps = stepsOf(order);
  return (
    <ol
      aria-label="Order progress"
      className="bg-card grid rounded-xl border p-4"
      style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
    >
      {steps.map(({ name, at, hint, state }, index) => (
        <li
          aria-current={state === "current" ? "step" : undefined}
          className="relative flex min-w-0 flex-col gap-1.5 pr-2"
          key={name}
        >
          {index < steps.length - 1 ? (
            <span
              aria-hidden
              className={`absolute top-2.5 right-0 left-6 h-0.5 rounded-full ${steps[index + 1]?.state === "done" ? "bg-primary" : "bg-border"}`}
            />
          ) : null}
          <span
            className={`relative grid size-5 place-items-center rounded-full border-2 ${STEP[state]}`}
          >
            {state === "done" ? (
              <CheckIcon className="size-3" strokeWidth={3} />
            ) : null}
            {state === "closed" || state === "refunded" ? (
              <XIcon className="size-3" strokeWidth={3} />
            ) : null}
          </span>
          <span
            className={`truncate text-sm font-medium ${state === "todo" ? "text-muted-foreground" : ""}`}
          >
            {name}
          </span>
          <span className="text-muted-foreground hidden truncate text-xs sm:block">
            {at ? (
              <time
                dateTime={new Date(at).toISOString()}
                suppressHydrationWarning
              >
                {formatDateTime(at)}
              </time>
            ) : (
              (hint ?? (state === "current" ? "Next step" : "—"))
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}

function PackContents({
  currency,
  item,
}: {
  currency: Order["currency"];
  item: Order["items"][number];
}) {
  return (
    <table className="mt-2 ml-15 w-[calc(100%-3.75rem)] text-xs tabular-nums">
      <caption className="text-muted-foreground mb-1 text-left font-medium">
        In this pack
      </caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">Item</th>
          <th scope="col">Quantity</th>
          <th scope="col">Unit price</th>
          <th scope="col">Share of the pack</th>
        </tr>
      </thead>
      <tbody>
        {item.children.map((child) => (
          <tr className="text-muted-foreground" key={child.id}>
            <td className="py-0.5 pr-2">
              <span aria-hidden="true">└ </span>
              {child.productSlug ? (
                <Link
                  className="text-foreground relative z-10 underline-offset-4 first-letter:uppercase hover:underline"
                  params={{ slug: child.productSlug }}
                  to="/products/:slug"
                >
                  {child.productName}
                </Link>
              ) : (
                <span className="text-foreground">{child.productName}</span>
              )}
              {child.variantName ? ` · ${child.variantName}` : ""}
              {child.variantSku ? (
                <span className="font-mono text-[11px]">
                  {" "}
                  {child.variantSku}
                </span>
              ) : null}
            </td>
            <td className="px-2 text-right">× {child.quantity}</td>
            <td className="px-2 text-right">
              {child.unitPrice ? formatPrice(child.unitPrice, currency) : "—"}
            </td>
            <td
              className="text-foreground pl-2 text-right"
              title="Share of the pack line’s total: refunds and VAT per item read it"
            >
              {formatPrice(child.allocatedAmount, currency)}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Items({ order }: { order: Order }) {
  const units = order.items.reduce((sum, { quantity }) => sum + quantity, 0);
  const totals = [
    ["Subtotal", formatPrice(order.subtotalAmount, order.currency)],
    ...(order.discountAmount || order.discounts.length
      ? [
          [
            `Discount · ${[...order.discounts.map(({ name }) => name), order.discountCode].filter(Boolean).join(" · ")}`,
            order.discountAmount
              ? `−${formatPrice(order.discountAmount, order.currency)}`
              : "Free shipping",
          ] as const,
        ]
      : []),
    ["Shipping", formatPrice(order.shippingAmount, order.currency)],
    ["Tax", formatPrice(order.taxAmount, order.currency)],
  ] as const;
  return (
    <Card className="gap-0 py-0">
      <CardHeader className="border-b py-3">
        <CardTitle>Items</CardTitle>
        <CardAction className="text-muted-foreground text-xs tabular-nums">
          {formatCount(units)} {units === 1 ? "unit" : "units"} ·{" "}
          {order.items.length} {order.items.length === 1 ? "line" : "lines"}
        </CardAction>
      </CardHeader>
      <ul className="divide-y">
        {order.items.map((item) => (
          <li className="relative px-4 py-3" key={item.id}>
            <div className="flex items-center gap-3">
              {item.productImage ? (
                <img
                  alt=""
                  className="size-12 shrink-0 rounded-lg object-cover"
                  height={48}
                  loading="lazy"
                  src={item.productImage}
                  width={48}
                />
              ) : (
                <span className="bg-muted size-12 shrink-0 rounded-lg" />
              )}
              <div className="flex min-w-0 flex-1 flex-col">
                <span className="flex min-w-0 items-center gap-1.5">
                  {item.productSlug ? (
                    <Link
                      className={`truncate font-medium ${ROW_LINK}`}
                      params={{ slug: item.productSlug }}
                      to="/products/:slug"
                    >
                      {item.productName}
                    </Link>
                  ) : (
                    <span className="truncate font-medium">
                      {item.productName}
                    </span>
                  )}
                  {item.giftOf ? (
                    <span className="text-success shrink-0 rounded bg-current/12 px-1.5 text-[11px] leading-5 font-medium">
                      Gift
                    </span>
                  ) : null}
                  {item.productId && item.variantId ? null : (
                    <span className="text-muted-foreground shrink-0 rounded bg-current/12 px-1.5 text-[11px] leading-5 font-medium">
                      {item.productId ? "Variant deleted" : "Product deleted"}
                    </span>
                  )}
                </span>
                {item.variantName ? (
                  <span className="text-muted-foreground truncate text-xs">
                    {item.variantName}
                  </span>
                ) : null}
                {item.variantSku ? (
                  <span className="text-muted-foreground truncate font-mono text-[11px]">
                    {item.variantSku}
                  </span>
                ) : null}
              </div>
              <div className="flex shrink-0 flex-col items-end tabular-nums">
                <span className="font-medium">
                  {formatPrice(item.totalPrice, order.currency)}
                </span>
                <span className="text-muted-foreground text-xs">
                  {item.quantity} ×{" "}
                  {formatPrice(item.unitPrice, order.currency)}
                </span>
                {item.discountAmount ? (
                  <span className="text-success text-xs">
                    −{formatPrice(item.discountAmount, order.currency)}
                  </span>
                ) : null}
              </div>
            </div>
            {item.children.length ? (
              <PackContents currency={order.currency} item={item} />
            ) : null}
          </li>
        ))}
      </ul>
      <dl className="bg-muted/40 grid grid-cols-[1fr_auto] gap-y-1.5 border-t px-4 py-3 tabular-nums">
        {totals.map(([name, amount]) => (
          <div className="contents" key={name}>
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="text-right">{amount}</dd>
          </div>
        ))}
        <dt className="mt-1.5 border-t border-dashed pt-2.5 font-semibold">
          Total
        </dt>
        <dd className="mt-1.5 border-t border-dashed pt-2.5 text-right text-base font-semibold">
          {formatPrice(order.totalAmount, order.currency)}
        </dd>
      </dl>
    </Card>
  );
}

function Confirm({
  action,
  description,
  disabled,
  onConfirm,
  title,
}: {
  action: string;
  description: string;
  disabled: boolean;
  onConfirm: () => void;
  title: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <AlertDialog onOpenChange={setOpen} open={open}>
      <AlertDialogTrigger
        render={<Button disabled={disabled} variant="destructive" />}
      >
        {action}…
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep Order</AlertDialogCancel>
          <AlertDialogAction
            onClick={() => {
              setOpen(false);
              onConfirm();
            }}
            variant="destructive"
          >
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
