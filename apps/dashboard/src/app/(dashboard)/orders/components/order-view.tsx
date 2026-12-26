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
import { useState } from "react";
import { toast } from "sonner";

import { Copyable } from "../../../../components/copyable";
import { ROW_LINK } from "../../../../components/row-link";
import { toastProblem } from "../../../../components/toaster";
import { api } from "../../../../lib/api";
import {
  customerName,
  formatCount,
  formatDateTime,
  formatList,
  formatPrice,
  formatRate,
} from "../../../../lib/format";
import { FEE_NOTE, SHIPPING_STATUSES } from "../constants";
import { AcceptedTerms } from "./accepted-terms";
import { Parcels } from "./order-parcels";
import {
  keptOf,
  OrderBadges,
  paidLate,
  refundDue,
  ShippingState,
  unalertedPlaces,
  unsentEmails,
} from "./order-status";
import { DeliveredTo } from "./shipping-address";
import { useOrder } from "./use-order";
import { OrderWithdrawals } from "./withdrawals";

type Order = OrderModel.orderResult;

function UnsentEmails({
  onSend,
  order,
  pending,
}: {
  onSend: () => void;
  order: Order;
  pending: boolean;
}) {
  const unsent = unsentEmails(order);
  const places = unalertedPlaces(order);
  if (!(unsent.length || places.length)) {
    return null;
  }
  return (
    <div className="mt-1 flex flex-col items-start gap-2">
      {unsent.length ? (
        <p className="text-warning text-xs text-pretty">
          Not emailed: {formatList(unsent)}. Send it again, or write to them.
        </p>
      ) : null}
      {places.length ? (
        <p className="text-warning text-xs text-pretty">
          {formatList(places)} not emailed about this new order.
        </p>
      ) : null}
      <Button disabled={pending} onClick={onSend} size="sm" variant="outline">
        Send Again
      </Button>
    </div>
  );
}

export function OrderView({ initial }: { initial: Order }) {
  const { advance, order, pending, refused, setOrder, startTransition } =
    useOrder(initial);
  const next = OrderModel.NEXT_STATUSES[order.status];

  const reload = async () => {
    const { data } = await api.orders({ id: order.id }).get();
    if (data) {
      setOrder(data);
    }
  };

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
        await reload();
        return;
      }
      setOrder(data);
      toast.success(done);
    });

  const sendEmails = () =>
    startTransition(async () => {
      const { data, error } = await api.orders({ id: order.id }).emails.post();
      if (error) {
        toastProblem(error.value);
        await reload();
        return;
      }
      setOrder(data);
      if (data.status === order.status) {
        toast.success("Emails up to date.");
      } else {
        toast.info("This order was refunded meanwhile.");
      }
    });

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center gap-2.5">
            <h1 className="font-mono text-2xl font-semibold tracking-tight tabular-nums">
              #{order.number}
            </h1>
            <OrderBadges order={order} />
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
          {next.includes("REFUNDED") && keptOf(order) ? (
            <Confirm
              action="Refund"
              description={`Stripe refunds ${formatPrice(keptOf(order), order.currency)} to ${customerName(order.customer)}. ${order.delivery.method === "PICKUP" ? "If the order is not picked up yet, its items go back on sale." : "Parcels not shipped yet are cancelled and their items go back on sale."} This can’t be undone.`}
              disabled={pending}
              onConfirm={() =>
                updateStatus("REFUNDED", `Order #${order.number} refunded.`)
              }
              title={`Refund order #${order.number}?`}
            />
          ) : null}
        </div>
      </header>

      {order.withdrawals.length ? (
        <OrderWithdrawals
          onChange={(changed) =>
            setOrder((current) => ({
              ...current,
              withdrawals: current.withdrawals.map((withdrawal) =>
                withdrawal.id === changed.id ? changed : withdrawal,
              ),
            }))
          }
          order={order}
        />
      ) : null}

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
              <Buyer order={order} />
              {order.customer.email ? (
                <Copyable value={order.customer.email}>
                  <a
                    className="truncate underline decoration-current/30 underline-offset-3 hover:decoration-current"
                    href={`mailto:${order.customer.email}`}
                  >
                    {order.customer.email}
                  </a>
                </Copyable>
              ) : null}
              <UnsentEmails
                onSend={sendEmails}
                order={order}
                pending={pending}
              />
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader>
              <CardTitle>
                {order.delivery.method === "PICKUP"
                  ? "Collected By Customer"
                  : "Ship To"}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <DeliveredTo order={order} />
              {order.maxDays ? (
                <p className="text-muted-foreground mt-2 text-xs">
                  Promised within {order.maxDays}{" "}
                  {order.maxDays === 1 ? "day" : "days"} of the order.
                </p>
              ) : null}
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
                  href={`https://dashboard.stripe.com/${order.stripeAccountId}/payments/${order.stripePaymentIntentId}`}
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
              <PaymentNotes order={order} />
              {order.status === "CANCELLED" ? null : (
                <p className="text-muted-foreground mt-2 text-xs tabular-nums">
                  Rechop fee{" "}
                  {formatPrice(order.applicationFeeAmount, order.currency)}
                  {FEE_NOTE[order.status]}
                </p>
              )}
              {order.termsId ? (
                <AcceptedTerms byAgent={!!order.placedBy} id={order.termsId} />
              ) : null}
            </CardContent>
          </Card>
        </aside>
      </div>
    </div>
  );
}

function PaymentNotes({ order }: { order: Order }) {
  const notes = [
    order.disputed &&
      "The customer contests this payment with their bank. Answer from your Stripe Dashboard: Stripe refuses a refund once the bank has taken the payment back.",
    refundDue(order) &&
      `${formatPrice(keptOf(order), order.currency)} did not reach the customer yet. Follow the refund in your Stripe Dashboard, or pay them back another way if it failed.`,
    order.status === "PAID" &&
      order.stripePaymentIntentId &&
      !order.disputed &&
      "To refund a part of it, open the payment in your Stripe Dashboard: this order follows.",
  ].filter(Boolean);
  return notes.map((note) => (
    <p className="text-muted-foreground mt-2 text-xs" key={note as string}>
      {note}
    </p>
  ));
}

const STEP = {
  done: "border-primary bg-primary text-primary-foreground",
  current: "border-primary bg-card ring-4 ring-primary/20",
  todo: "border-border bg-card",
  closed: "border-muted-foreground bg-muted-foreground text-background",
  refunded: "border-destructive bg-destructive text-white",
} as const;

const SHIPPED_STEPS = [
  { name: "Prepared", status: "PREPARED", date: "preparedAt" },
  { name: "Shipped", status: "SHIPPED", date: "shippedAt" },
  { name: "Delivered", status: "DELIVERED", date: "deliveredAt" },
] as const;

const PARCEL_STEPS = {
  HOME: SHIPPED_STEPS,
  RELAY: SHIPPED_STEPS,
  PICKUP: [
    { name: "Ready", status: "PREPARED", date: "preparedAt" },
    { name: "Picked Up", status: "DELIVERED", date: "deliveredAt" },
  ],
} as const;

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
  const parcelSteps = PARCEL_STEPS[order.delivery.method];
  if (order.status === "PENDING") {
    return [
      { name: "Awaiting Payment", at: order.createdAt, state: "current" },
      ...parcelSteps.map(({ name }): Step => ({
        name,
        at: null,
        state: "todo",
      })),
    ];
  }
  if (order.status === "CANCELLED") {
    return paidLate(order)
      ? [
          { name: "Cancelled", at: order.closedAt, state: "closed" },
          {
            name:
              order.refundedAmount === order.totalAmount
                ? "Paid Late, Refunded"
                : "Paid Late",
            at: order.paidAt,
            state: "refunded",
          },
        ]
      : [{ name: "Not Paid", at: order.closedAt, state: "closed" }];
  }
  const refunded = order.status === "REFUNDED";
  const parcels = order.fulfillments.filter(
    (parcel): parcel is ActiveParcel => parcel.status !== "CANCELLED",
  );
  const reached = parcelSteps
    .map(({ date, name, status }) => {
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
    })
    .filter(({ done }) => done || !refunded);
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
      ? [
          {
            name:
              order.lostAmount && !order.refundedAmount
                ? "Dispute Lost"
                : "Refunded",
            at: order.closedAt,
            state: "refunded",
          } as const,
        ]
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

function Rate({ taxRate }: { taxRate: number | null }) {
  return taxRate ? (
    <span className="text-muted-foreground block text-xs whitespace-nowrap">
      VAT {formatRate(taxRate)}
    </span>
  ) : null;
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
            <td className="px-2 text-right whitespace-nowrap">
              × {child.quantity}
            </td>
            <td className="px-2 text-right">
              {child.unitPrice ? formatPrice(child.unitPrice, currency) : "—"}
            </td>
            <td
              className="text-foreground pl-2 text-right"
              title="Share of the pack line’s total: refunds and VAT per item read it"
            >
              {formatPrice(child.allocatedAmount, currency)}
              <Rate taxRate={child.taxRate} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

const NO_VAT = {
  EXPORT:
    "No VAT: delivered outside the VAT area of the EU. Keep the proof that it left.",
  FRANCHISE: "No VAT: article 293 B of the French tax code.",
};

function Vat({ order: { currency, taxes, taxScheme } }: { order: Order }) {
  return taxScheme === "DOMESTIC" ? (
    taxes.map(({ netAmount, taxAmount, taxRate }) => (
      <div className="contents" key={taxRate}>
        <dt className="text-muted-foreground">
          Including {formatRate(taxRate)} VAT, on{" "}
          {formatPrice(netAmount, currency)}
        </dt>
        <dd className="text-right">{formatPrice(taxAmount, currency)}</dd>
      </div>
    ))
  ) : (
    <dd className="text-muted-foreground col-span-2">{NO_VAT[taxScheme]}</dd>
  );
}

const TAG =
  "shrink-0 rounded bg-current/12 px-1.5 text-[11px] leading-5 font-medium";

function ItemTags({ item }: { item: OrderModel.orderResult["items"][number] }) {
  return (
    <>
      {item.giftOf ? <span className={`text-success ${TAG}`}>Gift</span> : null}
      {item.perishable ? (
        <span className={`text-muted-foreground ${TAG}`}>Perishable</span>
      ) : null}
      {item.productId && item.variantId ? null : (
        <span className={`text-muted-foreground ${TAG}`}>
          {item.productId ? "Variant deleted" : "Product deleted"}
        </span>
      )}
    </>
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
    [
      order.delivery.method === "PICKUP" ? "Pickup" : "Shipping",
      formatPrice(order.shippingAmount, order.currency),
    ],
  ] as const;
  const returned = (
    [
      ["Refunded", order.refundedAmount],
      ["Lost in a dispute", order.lostAmount],
    ] as const
  ).flatMap(([name, amount]) =>
    amount ? [[name, `−${formatPrice(amount, order.currency)}`] as const] : [],
  );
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
                  <ItemTags item={item} />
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
                <Rate taxRate={item.taxRate} />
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
        <Vat order={order} />
        {returned.map(([name, amount]) => (
          <div className="contents" key={name}>
            <dt className="text-muted-foreground">{name}</dt>
            <dd className="text-right">{amount}</dd>
          </div>
        ))}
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

function Buyer({ order: { customer, status } }: { order: Order }) {
  return customer.id ? (
    <Link
      className="truncate font-medium underline decoration-current/30 underline-offset-3 hover:decoration-current"
      params={{ id: customer.id }}
      to="/customers/:id"
    >
      {customerName(customer)}
    </Link>
  ) : (
    <>
      <span className="truncate font-medium">{customerName(customer)}</span>
      <span className="text-muted-foreground text-xs text-pretty">
        {status === "PENDING"
          ? "Guest, not paid yet: they join your customers once they pay."
          : "Guest whose order was cancelled before they paid: their name and email were erased."}
      </span>
    </>
  );
}
