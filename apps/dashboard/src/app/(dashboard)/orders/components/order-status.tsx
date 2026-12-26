import { SHIP_WITHIN_DAYS } from "@rechop/server/modules/orders/constants";
import type * as OrderModel from "@rechop/server/modules/orders/model";
import { Badge } from "@rechop/ui/components/badge";

import { formatPickup, formatShopDay } from "../../../../lib/format";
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
    return "that it is ready";
  }
  return fulfillments.length > 1
    ? `the tracking number of parcel ${index + 1}`
    : "its tracking number";
};

export const unsentEmails = (
  order: Pick<
    Order,
    "delivery" | "fulfillments" | "notEmailed" | "withdrawals"
  >,
) => [
  ...(order.notEmailed ? ["its confirmation"] : []),
  ...order.fulfillments.flatMap((parcel, index) =>
    parcel.notEmailed ? [parcelEmail(order, index)] : [],
  ),
  ...order.withdrawals.flatMap(({ email, notEmailed }) =>
    notEmailed ? [`the receipt of their withdrawal, for ${email}`] : [],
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
    return ["Withdrawal", ORDER_BADGE.CANCELLED] as const;
  }
  const late = new Date(due.refundBy).getTime() < Date.now() && !hasLeft(order);
  return [
    `Withdrawal · Refund by ${formatShopDay(due.refundBy)}`,
    late ? ALERT : WARNING,
  ] as const;
};

const alertsOf = (order: Order) => [
  ...(order.withdrawals.length ? [withdrawalAlert(order)] : []),
  ...(order.disputed ? [["Disputed", ALERT] as const] : []),
  ...(order.lostAmount ? [["Dispute Lost", ALERT] as const] : []),
  ...(refundDue(order) ? [["Refund Due", WARNING] as const] : []),
  ...(order.status === "PAID" && order.refundedAmount
    ? [["Partially Refunded", WARNING] as const]
    : []),
  ...(paidLate(order) && order.refundedAmount === order.totalAmount
    ? [["Refunded", ALERT] as const]
    : []),
  ...(unsentEmails(order).length
    ? [["Customer Not Emailed", WARNING] as const]
    : []),
  ...(unalertedPlaces(order).length
    ? [["Location Not Emailed", WARNING] as const]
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
        {paidLate(order) ? "Cancelled" : STATUS[order.status]}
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
}: {
  method: OrderModel.DeliveryMethod;
  status: OrderModel.FulfillmentStatus;
}) {
  const names = method === "PICKUP" ? COLLECTED : SHIPPING;
  return (
    <span className="text-muted-foreground inline-flex items-center gap-1.5 text-sm whitespace-nowrap">
      <span aria-hidden className={`size-1.5 rounded-full ${DOT[status]}`} />
      {status === "CANCELLED" ? "Cancelled" : names[status]}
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
  const waiting = shipping === "PENDING" || shipping === "PREPARED";
  return (
    <span className="flex flex-wrap items-center gap-x-1.5">
      <ParcelState method={delivery.method} status={shipping} />
      {fulfillments.length > 1 ? (
        <span className="text-muted-foreground text-xs whitespace-nowrap tabular-nums">
          {fulfillments.length} parcels
        </span>
      ) : null}
      {delivery.method === "PICKUP" && pickupAt && waiting ? (
        <span className="text-muted-foreground text-xs whitespace-nowrap tabular-nums">
          Pickup {formatPickup(pickupAt, delivery.timeZone)}
        </span>
      ) : null}
      {delivery.method === "RELAY" && waiting ? (
        <span className="text-muted-foreground text-xs whitespace-nowrap">
          Relay Point
        </span>
      ) : null}
    </span>
  );
}
