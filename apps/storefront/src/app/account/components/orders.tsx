import { NETWORK_NAMES } from "@rechop/server/modules/carriers/constants";
import type {
  deliveryAddress,
  FulfillmentStatus,
  shopperOrder,
} from "@rechop/server/modules/orders/model";
import { useLocale } from "@teyik0/furin";
import { Link } from "@teyik0/furin/link";
import { useActionState, useState } from "react";

import { TaxLines } from "../../../components/tax-lines";
import { api } from "../../../lib/api";
import { formatDate, formatPickup, formatPrice } from "../../../lib/format";
import { contentsOf } from "../../../lib/order-line";
import { ghost, shot, textLink } from "../../../lib/styles";
import { m } from "../../../paraglide/messages";
import { Failure } from "./row";

export const PAGE = 25;

const STATUS = {
  PENDING: [m.account_status_pending, "text-mute"],
  PAID: [m.account_status_paid, "text-ochre"],
  CANCELLED: [m.account_status_cancelled, "text-mute"],
  REFUNDED: [m.account_status_refunded, "text-mute"],
} as const;

const SHIPPING = {
  PENDING: STATUS.PAID,
  PREPARED: [m.account_status_prepared, "text-ochre"],
  SHIPPED: [m.account_status_shipped, "text-ochre"],
  DELIVERED: [m.account_status_delivered, "text-leaf"],
} as const;

const COLLECTING = {
  ...SHIPPING,
  PREPARED: [m.account_status_ready, "text-leaf"],
  DELIVERED: [m.account_status_collected, "text-leaf"],
} as const;

const CLOSED = {
  CANCELLED: m.account_order_cancelled_on,
  REFUNDED: m.account_order_refunded_on,
} as const;

const PARCEL_STEPS = [
  ["preparedAt", m.account_step_prepared],
  ["shippedAt", m.account_step_shipped],
  ["deliveredAt", m.account_step_delivered],
] as const;

const PICKUP_STEPS = [
  ["preparedAt", m.account_step_ready],
  ["deliveredAt", m.account_step_collected],
] as const;

const PROGRESS = ["PENDING", "PREPARED", "SHIPPED", "DELIVERED"] as const;

const PARCEL = {
  PENDING: [m.account_parcel_pending, "text-ochre"],
  PREPARED: [m.account_parcel_prepared, "text-ochre"],
  SHIPPED: [m.account_parcel_shipped, "text-ochre"],
  DELIVERED: [m.account_parcel_delivered, "text-leaf"],
  CANCELLED: [m.account_parcel_cancelled, "text-mute"],
} as const satisfies Record<FulfillmentStatus, unknown>;

export function Orders({
  orders,
  storeId,
}: {
  orders: shopperOrder[];
  storeId: string;
}) {
  const [{ error, more, older }, loadOlder, pending] = useActionState<{
    error?: string;
    more: boolean;
    older: shopperOrder[];
  }>(
    async (previous) => {
      const { data, error: failure } = await api
        .stores({ storeId })
        .orders.get({
          query: {
            skip: orders.length + previous.older.length,
            take: PAGE,
          },
        });
      if (failure) {
        return { ...previous, error: m.account_orders_load_failed() };
      }
      return {
        more: data.length === PAGE,
        older: [...previous.older, ...data],
      };
    },
    { more: orders.length === PAGE, older: [] },
  );
  return (
    <>
      {orders.length === 0 ? (
        <div className="border-ink grid justify-items-start gap-4 border-t pt-6">
          <p className="text-mute">{m.account_orders_empty()}</p>
          <Link className={ghost} to="/collection">
            {m.account_orders_discover()}
          </Link>
        </div>
      ) : (
        <ul className="border-ink border-t">
          {[...orders, ...older].map((order) => (
            <Order key={order.id} order={order} />
          ))}
        </ul>
      )}
      {more ? (
        <form
          action={loadOlder}
          className="mt-6 grid justify-items-center gap-1.5"
        >
          <button className={ghost} disabled={pending} type="submit">
            {m.account_orders_older()}
          </button>
          {error ? <Failure>{error}</Failure> : null}
        </form>
      ) : null}
    </>
  );
}

function Order({ order }: { order: shopperOrder }) {
  const [label, tone] = order.shipping
    ? (order.delivery.method === "PICKUP" ? COLLECTING : SHIPPING)[
        order.shipping
      ]
    : STATUS[order.status];
  const count = order.items.reduce((sum, { quantity }) => sum + quantity, 0);
  return (
    <li className="border-line border-b">
      <details className="group">
        <summary className="grid cursor-pointer list-none grid-cols-[76px_minmax(0,1fr)_auto] items-center gap-x-3.5 gap-y-1 py-[18px] [grid-template-areas:'t_n_p''t_s_q'] md:grid-cols-[96px_1.2fr_1fr_.7fr_.7fr_20px] md:gap-x-5 md:[grid-template-areas:'t_n_s_q_p_c'] [&::-webkit-details-marker]:hidden">
          <span aria-hidden="true" className="flex [grid-area:t]">
            {order.items.slice(0, 3).map((item) => (
              <span
                className={`${shot} border-soft -ml-2.5 h-[46px] w-9 border-2 first:ml-0`}
                key={item.id}
              >
                {item.productImage ? (
                  <img
                    alt=""
                    className="size-full object-cover mix-blend-multiply"
                    height={46}
                    loading="lazy"
                    src={item.productImage}
                    width={36}
                  />
                ) : null}
              </span>
            ))}
          </span>
          <span className="text-[17px]/[1.3] tracking-[-0.01em] [grid-area:n]">
            {m.account_order_number({ number: order.number })}
            <span className="text-mute block text-[13px] tracking-normal">
              {formatDate(order.createdAt)}
            </span>
          </span>
          <span
            className={`text-label flex items-center gap-2 uppercase [grid-area:s] before:size-[7px] before:rounded-full before:bg-current ${tone}`}
          >
            {label()}
          </span>
          <span className="text-mute text-right [grid-area:q] md:text-left">
            {m.account_order_items({ count })}
          </span>
          <span className="text-right text-[17px] tabular-nums [grid-area:p]">
            {formatPrice(order.totalAmount, order.currency)}
          </span>
          <span
            aria-hidden="true"
            className="text-mute group-open:text-ink text-xl/none hidden text-center [grid-area:c] after:content-['+'] group-open:after:content-['−'] md:block"
          />
        </summary>
        <OrderDetail order={order} />
      </details>
    </li>
  );
}

const METHODS = {
  HOME: m.account_order_shipping,
  PICKUP: m.common_pickup,
  RELAY: m.common_relay,
};

const addressOf = (
  delivery: shopperOrder["delivery"],
): deliveryAddress | null => {
  switch (delivery.method) {
    case "HOME":
      return delivery.address;
    case "RELAY":
      return {
        ...delivery.address,
        name: delivery.name,
        line2: undefined,
      };
    default:
      return { ...delivery.address, name: delivery.name };
  }
};

function Destination({ order }: { order: shopperOrder }) {
  const { delivery } = order;
  const collected = delivery.method === "PICKUP";
  const address = addressOf(delivery);
  const locale = useLocale();
  if (!address) {
    return null;
  }
  return (
    <div>
      <h4 className="text-label mb-2 uppercase opacity-80">
        {METHODS[delivery.method]()}
      </h4>
      <address className="text-mute text-sm not-italic">
        {address.name}
        <br />
        {address.line1}
        {address.line2 ? (
          <>
            <br />
            {address.line2}
          </>
        ) : null}
        <br />
        {`${address.postalCode} ${address.city}`.trim()}
        {address.region ? `, ${address.region}` : null},{" "}
        {new Intl.DisplayNames([locale], { type: "region" }).of(
          address.country,
        )}
      </address>
      {collected && order.pickupAt ? (
        <p className="mt-2 text-sm tabular-nums">
          {m.checkout_collect_at({
            time: formatPickup(order.pickupAt, delivery.timeZone),
          })}
        </p>
      ) : null}
      {delivery.method === "RELAY" ? (
        <p className="text-mute mt-2 text-sm">
          {NETWORK_NAMES[delivery.network]}
          {delivery.recipient
            ? ` · ${delivery.recipient.firstName} ${delivery.recipient.lastName}`
            : null}
        </p>
      ) : null}
      {collected && delivery.instructions ? (
        <p className="text-mute mt-2 text-sm wrap-anywhere whitespace-pre-line">
          {delivery.instructions}
        </p>
      ) : null}
    </div>
  );
}

function OrderDetail({ order }: { order: shopperOrder }) {
  const { delivery } = order;
  const collected = delivery.method === "PICKUP";
  const method = METHODS[delivery.method];
  return (
    <div className="grid gap-9 pt-2 pb-9">
      {order.status === "CANCELLED" || order.status === "REFUNDED" ? (
        <p className="text-mute">
          {CLOSED[order.status]({
            date: formatDate(order.closedAt ?? order.updatedAt),
          })}
        </p>
      ) : (
        <Steps order={order} />
      )}
      <Parcels order={order} />
      <Withdraw order={order} />
      <div className="grid gap-7 md:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] md:gap-12">
        <ul className="grid content-start gap-3.5">
          {order.items.map((item) => (
            <li
              className="grid grid-cols-[56px_minmax(0,1fr)_auto] items-center gap-4"
              key={item.id}
            >
              <span className={`${shot} h-[72px] w-14`}>
                {item.productImage ? (
                  <img
                    alt=""
                    className="size-full object-cover mix-blend-multiply"
                    height={72}
                    loading="lazy"
                    src={item.productImage}
                    width={56}
                  />
                ) : null}
              </span>
              <span className="min-w-0">
                {item.productSlug ? (
                  <Link
                    className="block tracking-[-0.01em] first-letter:uppercase hover:underline"
                    params={{ slug: item.productSlug }}
                    to="/products/:slug"
                  >
                    {item.productName}
                  </Link>
                ) : (
                  <span className="block tracking-[-0.01em] first-letter:uppercase">
                    {item.productName}
                  </span>
                )}
                <span className="text-mute text-[13px]">
                  {[item.variantName, `× ${item.quantity}`]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
                {item.children.length ? (
                  <span className="text-mute block text-[13px]">
                    {m.account_order_contents({
                      items: contentsOf(item),
                    })}
                  </span>
                ) : null}
              </span>
              <span className="tabular-nums">
                {formatPrice(item.totalPrice, order.currency)}
              </span>
            </li>
          ))}
        </ul>
        <div className="grid content-start gap-5.5">
          <Destination order={order} />
          <dl className="text-mute grid grid-cols-[1fr_auto] gap-y-1.5 text-sm tabular-nums *:[dd]:text-right">
            <dt>{m.account_order_subtotal()}</dt>
            <dd>{formatPrice(order.subtotalAmount, order.currency)}</dd>
            <dt>{method()}</dt>
            <dd>
              {order.shippingAmount
                ? formatPrice(order.shippingAmount, order.currency)
                : (collected
                    ? m.common_pickup_free
                    : m.account_order_shipping_free)()}
            </dd>
            <dt className="border-line text-ink mt-1 border-t pt-2.5 text-[17px]">
              {m.account_order_total()}
            </dt>
            <dd className="border-line text-ink mt-1 border-t pt-2.5 text-[17px]">
              {formatPrice(order.totalAmount, order.currency)}
            </dd>
            <TaxLines
              currency={order.currency}
              taxes={order.taxes}
              taxScheme={order.taxScheme}
            />
            {order.refundedAmount ? (
              <>
                <dt>{m.account_order_refunded()}</dt>
                <dd>−{formatPrice(order.refundedAmount, order.currency)}</dd>
              </>
            ) : null}
          </dl>
        </div>
      </div>
    </div>
  );
}

function Withdraw({ order }: { order: shopperOrder }) {
  return order.withdrawable || order.withdrawnAt ? (
    <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
      {order.withdrawnAt ? (
        <p>{m.withdrawal_sent_on({ date: formatDate(order.withdrawnAt) })}</p>
      ) : null}
      {order.withdrawable ? (
        <Link
          className={ghost}
          search={{ order: String(order.number) }}
          to="/withdrawal"
        >
          {m.withdrawal_open()}
        </Link>
      ) : null}
    </div>
  ) : null;
}

function Steps({ order }: { order: shopperOrder }) {
  const collected = order.delivery.method === "PICKUP";
  const progress = PROGRESS.filter(
    (step) => !(collected && step === "SHIPPED"),
  );
  const reached = order.shipping ? progress.indexOf(order.shipping) : -1;
  const steps = [
    { label: m.account_step_paid, date: order.paidAt, done: reached >= 0 },
    ...(collected ? PICKUP_STEPS : PARCEL_STEPS).map(([key, label], index) => {
      const done = index < reached;
      const dates = order.fulfillments.flatMap((parcel) => parcel[key] ?? []);
      return {
        label,
        date: done ? latest(dates) : null,
        done,
      };
    }),
  ];
  return (
    <ol className="text-label grid uppercase md:auto-cols-fr md:grid-flow-col">
      {steps.map(({ date, done, label }) => (
        <li
          className={`border-l-2 pb-3.5 pl-4 md:border-t-2 md:border-l-0 md:pt-3 md:pl-0 ${done ? "border-ink" : "border-line text-mute"}`}
          key={label()}
        >
          {label()}
          <span className="text-mute block text-[13px] font-normal tracking-normal normal-case">
            {date ? formatDate(date) : !done && m.account_step_upcoming()}
          </span>
        </li>
      ))}
    </ol>
  );
}

const latest = (dates: Date[]) =>
  dates.length
    ? new Date(Math.max(...dates.map((date) => new Date(date).getTime())))
    : null;

function Parcels({ order: { fulfillments } }: { order: shopperOrder }) {
  const [only, ...others] = fulfillments;
  if (!others.length) {
    return only?.trackingNumber ? (
      <Tracking number={only.trackingNumber} />
    ) : null;
  }
  return (
    <ul className="border-line grid border-t md:grid-cols-2 md:gap-x-12">
      {fulfillments.map((parcel, index) => {
        const [label, tone] = PARCEL[parcel.status];
        return (
          <li
            className="border-line grid content-start gap-2 border-b py-4"
            key={parcel.id}
          >
            <h4 className="flex items-center justify-between gap-4 tracking-[-0.01em]">
              {m.account_parcel({
                number: index + 1,
                total: fulfillments.length,
              })}
              <span
                className={`text-label flex items-center gap-2 uppercase before:size-[7px] before:rounded-full before:bg-current ${tone}`}
              >
                {label()}
              </span>
            </h4>
            <ul className="text-mute grid gap-0.5 text-[13px]">
              {parcel.items.map(
                ({ orderItemId, productName, quantity, variantName }) => {
                  const name = [productName, variantName]
                    .filter(Boolean)
                    .join(" · ");
                  return (
                    <li key={orderItemId}>
                      {quantity === null
                        ? m.account_parcel_part({ name })
                        : `${name} × ${quantity}`}
                    </li>
                  );
                },
              )}
            </ul>
            {parcel.trackingNumber ? (
              <Tracking number={parcel.trackingNumber} />
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

function Tracking({ number }: { number: string }) {
  const [copy, setCopy] = useState<keyof typeof COPY>("idle");
  return (
    <p className="text-mute flex flex-wrap items-center gap-3.5 text-[13px]">
      <span className="text-label uppercase">{m.account_tracking()}</span>
      <span className="text-ink tracking-[0.04em] tabular-nums" translate="no">
        {number}
      </span>
      <button
        className={textLink}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(number);
            setCopy("copied");
          } catch {
            setCopy("failed");
          }
        }}
        type="button"
      >
        {COPY[copy]()}
      </button>
    </p>
  );
}

const COPY = {
  idle: m.account_tracking_copy,
  copied: m.account_tracking_copied,
  failed: m.account_tracking_copy_failed,
} as const;
