import { SHIP_WITHIN_DAYS } from "@rechop/server/modules/orders/constants";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import { Badge } from "@rechop/ui/components/badge";

import { formatPickup, formatShopDay } from "../../../../../lib/format";
import { m } from "../../../../../paraglide/messages";
import type { Subject } from "../constants";
import { COLLECTED, SHIPPING, STATUS } from "../constants";

const ORDER_BADGE = {
  PENDING: "bg-warning/10 text-warning dark:bg-warning/20",
  PAID: "bg-success/10 text-success dark:bg-success/20",
  CANCELLED: "bg-muted text-muted-foreground",
  REFUNDED: "bg-destructive/10 text-destructive dark:bg-destructive/20",
} satisfies Record<OrderModel.OrderStatus, string>;

const DOT = {
  PENDING: "bg-warning",
  PREPARED: "bg-muted-foreground/60",
  SHIPPED: "bg-primary",
  DELIVERED: "bg-success",
  CANCELLED: "bg-destructive",
} satisfies Record<OrderModel.FulfillmentStatus, string>;

type Order = Pick<
  OrderModel.orderResult,
  | "delivery"
  | "disputed"
  | "fulfillments"
  | "lostAmount"
  | "notEmailed"
  | "paidAt"
  | "refundedAmount"
  | "status"
  | "totalAmount"
  | "withdrawals"
>;

export const keptOf = ({
  lostAmount,
  refundedAmount,
  totalAmount,
}: Pick<Order, "lostAmount" | "refundedAmount" | "totalAmount">) =>
  totalAmount - refundedAmount - lostAmount;

export const refundDue = (order: Order) =>
  order.status !== "PAID" &&
  order.paidAt !== null &&
  !order.disputed &&
  keptOf(order) > 0;

export const paidLate = ({
  paidAt,
  status,
}: Pick<Order, "paidAt" | "status">) =>
  status === "CANCELLED" && paidAt !== null;

const parcelEmail = (
  { delivery, fulfillments }: Pick<Order, "delivery" | "fulfillments">,
  index: number,
) => {
  if (delivery.method === "PICKUP") {
    return m.orders_unsent_ready();
  }
  return fulfillments.length > 1
    ? m.orders_unsent_tracking_part({ part: index + 1 })
    : m.orders_unsent_tracking();
};

export const unsentEmails = (
  order: Pick<
    Order,
    "delivery" | "fulfillments" | "notEmailed" | "withdrawals"
  >,
) => [
  ...(order.notEmailed ? [m.orders_unsent_confirmation()] : []),
  ...order.fulfillments.flatMap((parcel, index) =>
    parcel.notEmailed ? [parcelEmail(order, index)] : [],
  ),
  ...order.withdrawals.flatMap(({ email, notEmailed }) =>
    notEmailed ? [m.orders_unsent_receipt({ email })] : [],
  ),
];

export const unalertedPlaces = ({
  fulfillments,
}: Pick<Order, "fulfillments">) =>
  fulfillments.flatMap(({ location, notAlerted }) =>
    notAlerted ? [location.name] : [],
  );

const WARNING = ORDER_BADGE.PENDING;
const ALERT = ORDER_BADGE.REFUNDED;

export const hasLeft = ({ fulfillments }: Pick<Order, "fulfillments">) =>
  fulfillments.some(
    ({ deliveredAt, shippedAt }) => shippedAt !== null || deliveredAt !== null,
  );

const withdrawalAlert = (order: Order) => {
  const [due] = order.withdrawals.filter(({ open }) => open);
  if (!due) {
    return [m.orders_withdrawal(), ORDER_BADGE.CANCELLED] as const;
  }
  const late = new Date(due.refundBy).getTime() < Date.now() && !hasLeft(order);
  return [
    m.orders_badge_withdrawal_due({ date: formatShopDay(due.refundBy) }),
    late ? ALERT : WARNING,
  ] as const;
};

const alertsOf = (order: Order) => [
  ...(order.withdrawals.length ? [withdrawalAlert(order)] : []),
  ...(order.disputed ? [[m.orders_badge_disputed(), ALERT] as const] : []),
  ...(order.lostAmount
    ? [[m.orders_badge_dispute_lost(), ALERT] as const]
    : []),
  ...(refundDue(order)
    ? [[m.orders_badge_refund_due(), WARNING] as const]
    : []),
  ...(order.status === "PAID" && order.refundedAmount
    ? [[m.orders_badge_partly_refunded(), WARNING] as const]
    : []),
  ...(paidLate(order) && order.refundedAmount === order.totalAmount
    ? [[m.orders_status_refunded(), ALERT] as const]
    : []),
  ...(unsentEmails(order).length
    ? [[m.orders_badge_not_emailed(), WARNING] as const]
    : []),
  ...(unalertedPlaces(order).length
    ? [[m.orders_badge_not_alerted(), WARNING] as const]
    : []),
];

export function AlertBadges({ order }: { order: Order }) {
  return alertsOf(order).map(([label, className]) => (
    <Badge className={className} key={label}>
      {label}
    </Badge>
  ));
}

export function OrderBadges({ order }: { order: Order }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      <Badge className={ORDER_BADGE[order.status]}>
        {paidLate(order) ? m.orders_status_cancelled() : STATUS[order.status]()}
      </Badge>
      <AlertBadges order={order} />
    </span>
  );
}

const SHIP_WITHIN = SHIP_WITHIN_DAYS * 86_400_000;

export const countOf = (
  facets: OrderModel.facets,
  statuses: OrderModel.OrderStatus[],
) => statuses.reduce((sum, status) => sum + facets.status[status], 0);

export const isLate = ({
  paidAt,
  pickupAt,
}: Pick<OrderModel.orderResult, "paidAt" | "pickupAt">) =>
  pickupAt
    ? new Date(pickupAt).getTime() < Date.now()
    : paidAt !== null && Date.now() - new Date(paidAt).getTime() > SHIP_WITHIN;

export function ParcelState({
  method,
  status,
  what = "parcel",
}: {
  method: OrderModel.DeliveryMethod;
  status: OrderModel.FulfillmentStatus;
  what?: Subject;
}) {
  const names = method === "PICKUP" ? COLLECTED : SHIPPING;
  return (
    <span className="text-muted-foreground inline-flex items-center gap-1.5 text-sm whitespace-nowrap">
      <span aria-hidden className={`size-1.5 rounded-full ${DOT[status]}`} />
      {status === "CANCELLED"
        ? m.orders_parcel_cancelled()
        : names[status]({ what })}
    </span>
  );
}

export function ShippingState({
  delivery,
  fulfillments,
  pickupAt,
  shipping,
}: Pick<
  OrderModel.orderResult,
  "delivery" | "fulfillments" | "pickupAt" | "shipping"
>) {
  if (!shipping) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <span className="flex flex-wrap items-center gap-x-1.5">
      <ParcelState method={delivery.method} status={shipping} what="order" />
      {fulfillments.length > 1 ? (
        <span className="text-muted-foreground text-xs whitespace-nowrap tabular-nums">
          {m.orders_parcel_count({ count: fulfillments.length })}
        </span>
      ) : null}
      {delivery.method === "PICKUP" &&
      pickupAt &&
      (shipping === "PENDING" || shipping === "PREPARED") ? (
        <span className="text-muted-foreground text-xs whitespace-nowrap tabular-nums">
          {m.orders_pickup_at({
            when: formatPickup(pickupAt, delivery.timeZone),
          })}
        </span>
      ) : null}
    </span>
  );
}
