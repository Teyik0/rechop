import type {
  orderResult,
  OrderStatus,
} from "@spice-world/server/modules/orders/model";
import { Link } from "@teyik0/furin/link";
import { useActionState, useState } from "react";

import { api } from "../../../lib/api";
import { formatDate, formatPrice } from "../../../lib/format";
import { ghost, shot, textLink } from "../../../lib/styles";
import { Failure } from "./row";

export const PAGE = 25;

export const LISTED: OrderStatus[] = ["PAID", "FULFILLED", "REFUNDED"];

const STATUS = {
  PENDING: ["Paiement en cours", "text-mute"],
  PAID: ["En préparation", "text-ochre"],
  FULFILLED: ["Prête à partir", "text-ochre"],
  CANCELLED: ["Annulée", "text-mute"],
  REFUNDED: ["Remboursée", "text-mute"],
} as const;

const SHIPPING = {
  SHIPPED: ["Expédiée", "text-ochre"],
  DELIVERED: ["Livrée", "text-leaf"],
} as const;

const STEPS = [
  ["paidAt", "Payée"],
  ["fulfilledAt", "Préparée"],
  ["shippedAt", "Expédiée"],
  ["deliveredAt", "Livrée"],
] as const;

const countries = new Intl.DisplayNames("fr", { type: "region" });

const SHIPPING_STEPS = ["PENDING", "SHIPPED", "DELIVERED"] as const;

export function Orders({
  orders,
  userId,
}: {
  orders: orderResult[];
  userId: string;
}) {
  const [{ error, more, older }, loadOlder, pending] = useActionState<{
    error?: string;
    more: boolean;
    older: orderResult[];
  }>(
    async (previous) => {
      const { data, error: failure } = await api.orders.get({
        query: {
          skip: orders.length + previous.older.length,
          status: LISTED,
          take: PAGE,
          userId,
        },
      });
      if (failure) {
        return { ...previous, error: "Chargement impossible. Réessayez." };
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
          <p className="text-mute">Aucune commande pour l’instant.</p>
          <Link className={ghost} to="/collection">
            Découvrir la collection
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
            Commandes plus anciennes
          </button>
          {error ? <Failure>{error}</Failure> : null}
        </form>
      ) : null}
    </>
  );
}

function Order({ order }: { order: orderResult }) {
  const [label, tone] =
    order.status === "FULFILLED" && order.shippingStatus !== "PENDING"
      ? SHIPPING[order.shippingStatus]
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
            Commande n°&nbsp;{order.number}
            <span className="text-mute block text-[13px] tracking-normal">
              {formatDate(order.createdAt)}
            </span>
          </span>
          <span
            className={`text-label flex items-center gap-2 uppercase [grid-area:s] before:size-[7px] before:rounded-full before:bg-current ${tone}`}
          >
            {label}
          </span>
          <span className="text-mute text-right [grid-area:q] md:text-left">
            {count} article{count > 1 ? "s" : ""}
          </span>
          <span className="text-right text-[17px] tabular-nums [grid-area:p]">
            {formatPrice(order.totalAmount)}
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

function OrderDetail({ order }: { order: orderResult }) {
  const address = order.shippingAddress;
  const reached =
    order.status === "FULFILLED"
      ? 2 + SHIPPING_STEPS.indexOf(order.shippingStatus)
      : Number(order.status === "PAID");
  return (
    <div className="grid gap-9 pt-2 pb-9">
      {order.status === "CANCELLED" || order.status === "REFUNDED" ? (
        <p className="text-mute">
          {STATUS[order.status][0]} le{" "}
          {formatDate(order.closedAt ?? order.updatedAt)}.
        </p>
      ) : (
        <ol className="text-label grid uppercase md:grid-cols-4">
          {STEPS.map(([key, step], index) => {
            const date = order[key];
            return (
              <li
                className={`border-l-2 pb-3.5 pl-4 md:border-t-2 md:border-l-0 md:pt-3 md:pl-0 ${index < reached ? "border-ink" : "border-line text-mute"}`}
                key={key}
              >
                {step}
                <span className="text-mute block text-[13px] font-normal tracking-normal normal-case">
                  {date ? formatDate(date) : index >= reached && "À venir"}
                </span>
              </li>
            );
          })}
        </ol>
      )}
      {order.trackingNumber ? <Tracking number={order.trackingNumber} /> : null}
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
                  <a
                    className="block tracking-[-0.01em] first-letter:uppercase hover:underline"
                    href={`/produits/${item.productSlug}`}
                  >
                    {item.productName}
                  </a>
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
                {item.contents.length ? (
                  <ul
                    aria-label={`Contenu de ${item.productName}`}
                    className="text-mute mt-1 grid gap-0.5 text-[13px]"
                  >
                    {item.contents.map((content) => (
                      <li
                        key={
                          content.variantId ??
                          `${content.productName} ${content.variantName}`
                        }
                      >
                        {content.quantity} × {content.productName}
                        {content.variantName
                          ? ` — ${content.variantName}`
                          : null}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </span>
              <span className="tabular-nums">
                {formatPrice(item.totalPrice)}
              </span>
            </li>
          ))}
        </ul>
        <div className="grid content-start gap-5.5">
          {address ? (
            <div>
              <h4 className="text-label mb-2 uppercase opacity-80">
                Livraison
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
                {address.postalCode} {address.city},{" "}
                {countries.of(address.country)}
              </address>
            </div>
          ) : null}
          <dl className="text-mute grid grid-cols-[1fr_auto] gap-y-1.5 text-sm tabular-nums *:[dd]:text-right">
            <dt>Sous-total</dt>
            <dd>{formatPrice(order.subtotalAmount)}</dd>
            <dt>Livraison</dt>
            <dd>
              {order.shippingAmount
                ? formatPrice(order.shippingAmount)
                : "Offerte"}
            </dd>
            <dt className="border-line text-ink mt-1 border-t pt-2.5 text-[17px]">
              Total
            </dt>
            <dd className="border-line text-ink mt-1 border-t pt-2.5 text-[17px]">
              {formatPrice(order.totalAmount)}
            </dd>
          </dl>
        </div>
      </div>
    </div>
  );
}

function Tracking({ number }: { number: string }) {
  const [copyLabel, setCopyLabel] = useState("Copier");
  return (
    <p className="text-mute flex flex-wrap items-center gap-3.5 text-[13px]">
      <span className="text-label uppercase">Suivi</span>
      <span className="text-ink tracking-[0.04em] tabular-nums" translate="no">
        {number}
      </span>
      <button
        className={textLink}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(number);
            setCopyLabel("Copié");
          } catch {
            setCopyLabel("Copie impossible");
          }
        }}
        type="button"
      >
        {copyLabel}
      </button>
    </p>
  );
}
