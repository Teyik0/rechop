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
import { Input } from "@rechop/ui/components/input";
import { Label } from "@rechop/ui/components/label";
import { Spinner } from "@rechop/ui/components/spinner";
import { Link } from "@teyik0/furin/link";
import {
  CheckIcon,
  CopyIcon,
  ExternalLinkIcon,
  MapPinIcon,
  PackageCheckIcon,
  TruckIcon,
  XIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { Fragment, useState, useTransition } from "react";
import { toast } from "sonner";

import { ROW_LINK } from "../../../../components/row-link";
import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import {
  formatCount,
  formatDateTime,
  formatPrice,
  label,
} from "../../../../lib/format";
import { isShippable, OrderStatusBadge, ShippingState } from "./order-status";

type Order = OrderModel.orderResult;

const regions = new Intl.DisplayNames(["en"], { type: "region" });
const COUNTRY_CODE = /^[A-Z]{2}$/u;
const countryName = (code: string) =>
  COUNTRY_CODE.test(code) ? regions.of(code) : code;

function useLatestOrder(initial: Order) {
  const [order, setOrder] = useState(initial);
  const [loaded, setLoaded] = useState(initial);
  if (initial !== loaded) {
    setLoaded(initial);
    if (new Date(initial.updatedAt) >= new Date(order.updatedAt)) {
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

  const updateShipping = (body: OrderModel.updateShippingBody, done: string) =>
    startTransition(async () => {
      const { data, error } = await api
        .orders({ id: order.id })
        .shipping.patch(body);
      if (error) {
        toastProblem(error.value);
        return;
      }
      setOrder(data);
      toast.success(done);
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
            <ShippingState {...order} />
          </div>
          <p className="text-muted-foreground text-sm">
            Placed{" "}
            <time
              dateTime={new Date(order.createdAt).toISOString()}
              suppressHydrationWarning
            >
              {formatDateTime(order.createdAt)}
            </time>{" "}
            ·{" "}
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
              description={`Stripe refunds ${formatPrice(order.totalAmount, order.currency)} to ${order.user.name || "the customer"}. Items not shipped yet go back on sale. This can’t be undone.`}
              disabled={pending}
              onConfirm={() =>
                updateStatus("REFUNDED", `Order #${order.number} refunded.`)
              }
              title={`Refund order #${order.number}?`}
            />
          ) : null}
          {next.includes("FULFILLED") ? (
            <Button
              disabled={pending}
              onClick={() =>
                updateStatus("FULFILLED", `Order #${order.number} fulfilled.`)
              }
            >
              {pending ? (
                <Spinner data-icon="inline-start" />
              ) : (
                <CheckIcon data-icon="inline-start" />
              )}
              Mark as Fulfilled
            </Button>
          ) : null}
        </div>
      </header>

      <Progress order={order} />

      <div className="grid items-start gap-6 @3xl/main:grid-cols-[minmax(0,1fr)_20rem]">
        <Items order={order} />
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

          {isShippable(order.status) || order.trackingNumber ? (
            <Shipment
              onUpdate={updateShipping}
              order={order}
              pending={pending}
            />
          ) : null}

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

function Shipment({
  onUpdate,
  order,
  pending,
}: {
  onUpdate: (body: OrderModel.updateShippingBody, done: string) => void;
  order: Order;
  pending: boolean;
}) {
  return (
    <Card size="sm">
      <CardHeader>
        <CardTitle>Shipment</CardTitle>
        <CardAction>
          <ShippingState {...order} />
        </CardAction>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        {order.trackingNumber ? (
          <div className="flex flex-col gap-0.5">
            <span className="text-muted-foreground text-xs">
              Tracking Number
            </span>
            <Copyable value={order.trackingNumber}>
              <span className="truncate font-mono">{order.trackingNumber}</span>
            </Copyable>
          </div>
        ) : null}
        {order.status === "PAID" ? (
          <p className="text-muted-foreground text-pretty">
            Mark the order as fulfilled to ship it.
          </p>
        ) : null}
        {order.status === "FULFILLED" && order.shippingStatus === "PENDING" ? (
          <form
            className="flex flex-col gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              const trackingNumber = String(
                new FormData(e.currentTarget).get("trackingNumber"),
              ).trim();
              onUpdate(
                { shippingStatus: "SHIPPED", trackingNumber },
                `Order #${order.number} shipped. The customer gets an email.`,
              );
            }}
          >
            <Label htmlFor="trackingNumber">Tracking Number</Label>
            <div className="flex gap-2">
              <Input
                autoComplete="off"
                className="font-mono"
                id="trackingNumber"
                name="trackingNumber"
                placeholder="6A12345678901…"
                required
                spellCheck={false}
              />
              <Button disabled={pending} type="submit">
                <TruckIcon data-icon="inline-start" />
                Ship
              </Button>
            </div>
          </form>
        ) : null}
        {order.status === "FULFILLED" && order.shippingStatus === "SHIPPED" ? (
          <Button
            disabled={pending}
            onClick={() =>
              onUpdate(
                { shippingStatus: "DELIVERED" },
                `Order #${order.number} delivered.`,
              )
            }
            variant="outline"
          >
            <PackageCheckIcon data-icon="inline-start" />
            Mark as Delivered
          </Button>
        ) : null}
      </CardContent>
    </Card>
  );
}

const STEP = {
  done: "border-primary bg-primary text-primary-foreground",
  current: "border-primary bg-card ring-4 ring-primary/20",
  todo: "border-border bg-card",
  CANCELLED: "border-muted-foreground bg-muted-foreground text-background",
  REFUNDED: "border-destructive bg-destructive text-white",
} as const;

const HINT = { current: "Next step", todo: "—" } as const;

function Progress({ order }: { order: Order }) {
  const closed = order.status === "CANCELLED" || order.status === "REFUNDED";
  const reached = [
    { name: "Placed", at: order.createdAt, done: true },
    {
      name: "Paid",
      at: order.paidAt,
      done: order.status !== "PENDING" && order.status !== "CANCELLED",
    },
    {
      name: "Fulfilled",
      at: order.fulfilledAt,
      done: order.status === "FULFILLED" || order.fulfilledAt !== null,
    },
    {
      name: "Shipped",
      at: order.shippedAt,
      done: order.shippingStatus !== "PENDING",
    },
    {
      name: "Delivered",
      at: order.deliveredAt,
      done: order.shippingStatus === "DELIVERED",
    },
  ].filter(({ done }) => done || !closed);
  const current = reached.findIndex(({ done }) => !done);
  const steps: { name: string; at: Date | null; state: keyof typeof STEP }[] =
    reached.map(({ name, at, done }, index) => {
      if (done) {
        return { name, at, state: "done" };
      }
      return { name, at, state: index === current ? "current" : "todo" };
    });
  if (order.status === "CANCELLED" || order.status === "REFUNDED") {
    steps.push({
      name: label(order.status),
      at: order.closedAt,
      state: order.status,
    });
  }

  return (
    <ol
      aria-label="Order progress"
      className="bg-card grid rounded-xl border p-4"
      style={{ gridTemplateColumns: `repeat(${steps.length}, minmax(0, 1fr))` }}
    >
      {steps.map(({ name, at, state }, index) => (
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
            {state === "CANCELLED" || state === "REFUNDED" ? (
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
              HINT[state === "current" ? "current" : "todo"]
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}

type Line = Pick<Order["items"][number], "quantity" | "shipsFrom">;

const shipmentsOf = ({ quantity, shipsFrom }: Line) => {
  const takenPerStock = new Map<string, number>();
  for (const { inventoryId, quantity: taken } of shipsFrom) {
    const stock = inventoryId ?? "";
    takenPerStock.set(stock, (takenPerStock.get(stock) ?? 0) + taken);
  }
  const places = new Map<string, { name: string; units: Set<number> }>();
  for (const { inventoryId, locationId, name, quantity: taken } of shipsFrom) {
    const total = takenPerStock.get(inventoryId ?? "") || 1;
    const place = places.get(locationId) ?? { name, units: new Set() };
    place.units.add((taken * quantity) / total);
    places.set(locationId, place);
  }
  const counts = [...places.values()].map(({ units }) =>
    units.size === 1 ? ([...units][0] ?? 0) : 0,
  );
  const exact =
    counts.every((count) => Number.isInteger(count) && count > 0) &&
    counts.reduce((sum, count) => sum + count, 0) === quantity;
  return [...places].map(([locationId, { name }], index) => ({
    locationId,
    name,
    units: exact ? counts[index] : undefined,
  }));
};

const locationsOf = (lines: Line[]) =>
  new Set(lines.flatMap(({ shipsFrom }) => shipsFrom.map((s) => s.locationId)));

const shipsPerLine = (item: Order["items"][number]) =>
  item.children.length > 0 && locationsOf([item, ...item.children]).size > 1;

const wholeLine = (item: Order["items"][number]): Line => ({
  quantity: item.quantity,
  shipsFrom: [item, ...item.children].flatMap(({ shipsFrom }) => shipsFrom),
});

const readyPacks = ({ shipsFrom }: Line) =>
  shipsFrom.reduce((sum, { quantity }) => sum + quantity, 0);

const assembledLine = (item: Order["items"][number], child: Line): Line => ({
  quantity:
    (child.quantity * (item.quantity - readyPacks(item))) / item.quantity,
  shipsFrom: child.shipsFrom,
});

function ItemShipsFrom({ item }: { item: Order["items"][number] }) {
  return (
    <ShipsFrom
      line={
        shipsPerLine(item)
          ? { quantity: readyPacks(item), shipsFrom: item.shipsFrom }
          : wholeLine(item)
      }
      ordered={item.quantity}
    />
  );
}

function ShipsFrom({ line, ordered }: { line: Line; ordered: number }) {
  const shipments = shipmentsOf(line);
  if (!shipments.length) {
    return null;
  }
  const partial = shipments.length > 1 || line.quantity !== ordered;
  return (
    <span className="text-muted-foreground flex min-w-0 items-center gap-1 text-xs">
      <MapPinIcon aria-hidden="true" className="size-3 shrink-0" />
      <span className="truncate">
        Ships from{" "}
        {shipments.map(({ locationId, name, units }, index) => (
          <Fragment key={locationId}>
            {index ? " · " : null}
            <span className="text-foreground">{name}</span>
            {partial && units !== undefined ? (
              <span className="tabular-nums"> × {formatCount(units)}</span>
            ) : null}
          </Fragment>
        ))}
      </span>
    </span>
  );
}

function PackContents({
  currency,
  item,
  perLine,
}: {
  currency: Order["currency"];
  item: Order["items"][number];
  perLine: boolean;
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
              {perLine ? (
                <span className="ml-3.5 block">
                  <ShipsFrom
                    line={assembledLine(item, child)}
                    ordered={child.quantity}
                  />
                </span>
              ) : null}
            </td>
            <td className="px-2 text-right">× {child.quantity}</td>
            <td className="px-2 text-right">
              {child.unitPrice || child.variantId !== null
                ? formatPrice(child.unitPrice, currency)
                : "—"}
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
                <ItemShipsFrom item={item} />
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
              <PackContents
                currency={order.currency}
                item={item}
                perLine={shipsPerLine(item)}
              />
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

function Copyable({ children, value }: { children: ReactNode; value: string }) {
  return (
    <div className="flex min-w-0 items-center gap-1">
      {children}
      <Button
        aria-label={`Copy ${value}`}
        className="shrink-0"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(value);
            toast.success("Copied to clipboard.");
          } catch {
            toast.error("Couldn’t copy to the clipboard.");
          }
        }}
        size="icon-xs"
        variant="ghost"
      >
        <CopyIcon />
      </Button>
    </div>
  );
}
