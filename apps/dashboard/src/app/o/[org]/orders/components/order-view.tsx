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
import { CheckIcon, ExternalLinkIcon, XIcon } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";

import { Copyable } from "../../../../../components/copyable";
import { Link } from "../../../../../components/link";
import { ROW_LINK } from "../../../../../components/row-link";
import { toastProblem } from "../../../../../components/toaster";
import { api } from "../../../../../lib/api";
import {
  customerName,
  formatDateTime,
  formatList,
  formatPrice,
  formatRate,
  plural,
} from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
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
import { Timed } from "./timed";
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
          {m.orders_unsent({ emails: formatList(unsent) })}
        </p>
      ) : null}
      {places.length ? (
        <p className="text-warning text-xs text-pretty">
          {m.orders_unalerted({ places: formatList(places) })}
        </p>
      ) : null}
      <Button disabled={pending} onClick={onSend} size="sm" variant="outline">
        {m.orders_send_again()}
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
        toast.success(m.orders_emails_sent());
      } else {
        toast.info(m.orders_refunded_meanwhile());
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
                <Timed
                  at={order.paidAt}
                  message={m.orders_paid_on}
                  when={formatDateTime(order.paidAt)}
                />{" "}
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
              action={m.orders_cancel()}
              description={m.orders_cancel_hint()}
              disabled={pending}
              onConfirm={() =>
                updateStatus(
                  "CANCELLED",
                  m.orders_cancelled({ number: order.number }),
                )
              }
              title={m.orders_cancel_title({ number: order.number })}
            />
          ) : null}
          {next.includes("REFUNDED") && keptOf(order) ? (
            <Confirm
              action={m.orders_refund()}
              description={(order.delivery.method === "PICKUP"
                ? m.orders_refund_hint_pickup
                : m.orders_refund_hint)({
                amount: formatPrice(keptOf(order), order.currency),
                name: customerName(order.customer),
              })}
              disabled={pending}
              onConfirm={() =>
                updateStatus(
                  "REFUNDED",
                  m.orders_refunded({ number: order.number }),
                )
              }
              title={m.orders_refund_title({ number: order.number })}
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
              <CardTitle>{m.orders_column_customer()}</CardTitle>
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
                  ? m.orders_collected_by()
                  : m.orders_ship_to()}
              </CardTitle>
            </CardHeader>
            <CardContent>
              <DeliveredTo order={order} />
              {order.maxDays ? (
                <p className="text-muted-foreground mt-2 text-xs">
                  {m.orders_promised({ count: order.maxDays })}
                </p>
              ) : null}
            </CardContent>
          </Card>

          <Card size="sm">
            <CardHeader>
              <CardTitle>{m.orders_payment()}</CardTitle>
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
                    ? m.orders_payment_awaited()
                    : m.orders_payment_none()}
                </span>
              )}
              <PaymentNotes order={order} />
              {order.status === "CANCELLED" ? null : (
                <p className="text-muted-foreground mt-2 text-xs tabular-nums">
                  {FEE_NOTE[order.status]({
                    amount: formatPrice(
                      order.applicationFeeAmount,
                      order.currency,
                    ),
                  })}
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
    order.disputed && m.orders_note_disputed(),
    refundDue(order) &&
      m.orders_note_refund_due({
        amount: formatPrice(keptOf(order), order.currency),
      }),
    order.status === "PAID" &&
      order.stripePaymentIntentId &&
      !order.disputed &&
      m.orders_note_partial(),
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

const PARCEL_STEPS = {
  HOME: [
    {
      name: m.orders_progress_prepared,
      status: "PREPARED",
      date: "preparedAt",
    },
    { name: m.orders_shipped, status: "SHIPPED", date: "shippedAt" },
    { name: m.orders_delivered, status: "DELIVERED", date: "deliveredAt" },
  ],
  PICKUP: [
    { name: m.orders_progress_ready, status: "PREPARED", date: "preparedAt" },
    { name: m.orders_picked_up, status: "DELIVERED", date: "deliveredAt" },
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
      {
        name: m.orders_status_pending(),
        at: order.createdAt,
        state: "current",
      },
      ...parcelSteps.map(({ name }): Step => ({
        name: name({ what: "order" }),
        at: null,
        state: "todo",
      })),
    ];
  }
  if (order.status === "CANCELLED") {
    return paidLate(order)
      ? [
          {
            name: m.orders_status_cancelled(),
            at: order.closedAt,
            state: "closed",
          },
          {
            name:
              order.refundedAmount === order.totalAmount
                ? m.orders_progress_paid_late_refunded()
                : m.orders_progress_paid_late(),
            at: order.paidAt,
            state: "refunded",
          },
        ]
      : [
          {
            name: m.orders_status_not_paid(),
            at: order.closedAt,
            state: "closed",
          },
        ];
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
        name: name({ what: "order" }),
        done,
        at: done && dates.length ? latest(dates) : null,
        hint: there.length
          ? m.orders_progress_of({ done: there.length, total: parcels.length })
          : undefined,
      };
    })
    .filter(({ done }) => done || !refunded);
  const current = reached.findIndex(({ done }) => !done);
  return [
    { name: m.orders_status_paid(), at: order.paidAt, state: "done" },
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
                ? m.orders_badge_dispute_lost()
                : m.orders_status_refunded(),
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
      aria-label={m.orders_progress()}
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
              (hint ?? (state === "current" ? m.orders_progress_next() : "—"))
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
      {m.orders_vat({ rate: formatRate(taxRate) })}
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
        {m.orders_pack_contents()}
      </caption>
      <thead className="sr-only">
        <tr>
          <th scope="col">{m.orders_item()}</th>
          <th scope="col">{m.orders_quantity()}</th>
          <th scope="col">{m.orders_unit_price()}</th>
          <th scope="col">{m.orders_pack_share()}</th>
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
              title={m.orders_pack_share_hint()}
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
  EXPORT: m.orders_vat_export,
  FRANCHISE: m.orders_vat_exempt,
};

function Vat({ order: { currency, taxes, taxScheme } }: { order: Order }) {
  return taxScheme === "DOMESTIC" ? (
    taxes.map(({ netAmount, taxAmount, taxRate }) => (
      <div className="contents" key={taxRate}>
        <dt className="text-muted-foreground">
          {m.orders_vat_including({
            amount: formatPrice(netAmount, currency),
            rate: formatRate(taxRate),
          })}
        </dt>
        <dd className="text-right">{formatPrice(taxAmount, currency)}</dd>
      </div>
    ))
  ) : (
    <dd className="text-muted-foreground col-span-2">{NO_VAT[taxScheme]()}</dd>
  );
}

const TAG =
  "shrink-0 rounded bg-current/12 px-1.5 text-[11px] leading-5 font-medium";

function ItemTags({ item }: { item: OrderModel.orderResult["items"][number] }) {
  return (
    <>
      {item.giftOf ? (
        <span className={`text-success ${TAG}`}>{m.orders_gift()}</span>
      ) : null}
      {item.perishable ? (
        <span className={`text-muted-foreground ${TAG}`}>
          {m.orders_perishable()}
        </span>
      ) : null}
      {item.productId && item.variantId ? null : (
        <span className={`text-muted-foreground ${TAG}`}>
          {item.productId
            ? m.orders_variant_deleted()
            : m.orders_product_deleted()}
        </span>
      )}
    </>
  );
}

function Items({ order }: { order: Order }) {
  const units = order.items.reduce((sum, { quantity }) => sum + quantity, 0);
  const totals = [
    [m.orders_subtotal(), formatPrice(order.subtotalAmount, order.currency)],
    ...(order.discountAmount || order.discounts.length
      ? [
          [
            m.orders_discount({
              names: [
                ...order.discounts.map(({ name }) => name),
                order.discountCode,
              ]
                .filter(Boolean)
                .join(" · "),
            }),
            order.discountAmount
              ? `−${formatPrice(order.discountAmount, order.currency)}`
              : m.orders_free_shipping(),
          ] as const,
        ]
      : []),
    [
      order.delivery.method === "PICKUP"
        ? m.orders_pickup()
        : m.orders_column_shipping(),
      formatPrice(order.shippingAmount, order.currency),
    ],
  ] as const;
  const returned = (
    [
      [m.orders_refunded_amount(), order.refundedAmount],
      [m.orders_lost_amount(), order.lostAmount],
    ] as const
  ).flatMap(([name, amount]) =>
    amount ? [[name, `−${formatPrice(amount, order.currency)}`] as const] : [],
  );
  return (
    <Card className="gap-0 py-0">
      <CardHeader className="border-b py-3">
        <CardTitle>{m.orders_items()}</CardTitle>
        <CardAction className="text-muted-foreground text-xs tabular-nums">
          {m.orders_units(plural(units))} ·{" "}
          {m.orders_lines(plural(order.items.length))}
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
          {m.common_total()}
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
          <AlertDialogCancel>{m.orders_keep()}</AlertDialogCancel>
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
          ? m.orders_guest_unpaid()
          : m.orders_guest_erased()}
      </span>
    </>
  );
}
