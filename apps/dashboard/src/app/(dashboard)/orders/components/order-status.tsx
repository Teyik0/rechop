import type * as OrderModel from "@rechop/server/modules/orders/model";
import { Badge } from "@rechop/ui/components/badge";

import { SHIPPING, STATUS } from "../constants";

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

type Money = Pick<
  OrderModel.orderResult,
  | "disputed"
  | "lostAmount"
  | "paidAt"
  | "refundedAmount"
  | "status"
  | "totalAmount"
>;

export const keptOf = ({
  lostAmount,
  refundedAmount,
  totalAmount,
}: Pick<Money, "lostAmount" | "refundedAmount" | "totalAmount">) =>
  totalAmount - refundedAmount - lostAmount;

export const refundDue = (order: Money) =>
  order.status !== "PAID" &&
  order.paidAt !== null &&
  !order.disputed &&
  keptOf(order) > 0;

export const paidLate = ({
  paidAt,
  status,
}: Pick<Money, "paidAt" | "status">) =>
  status === "CANCELLED" && paidAt !== null;

const WARNING = ORDER_BADGE.PENDING;
const ALERT = ORDER_BADGE.REFUNDED;

const moneyBadges = (order: Money) => [
  ...(order.disputed ? [["Disputed", ALERT] as const] : []),
  ...(order.lostAmount ? [["Dispute Lost", ALERT] as const] : []),
  ...(refundDue(order) ? [["Refund Due", WARNING] as const] : []),
  ...(order.status === "PAID" && order.refundedAmount
    ? [["Partially Refunded", WARNING] as const]
    : []),
  ...(paidLate(order) && order.refundedAmount === order.totalAmount
    ? [["Refunded", ALERT] as const]
    : []),
];

export function MoneyBadges({ order }: { order: Money }) {
  return moneyBadges(order).map(([label, className]) => (
    <Badge className={className} key={label}>
      {label}
    </Badge>
  ));
}

export function OrderBadges({ order }: { order: Money }) {
  return (
    <span className="flex flex-wrap items-center gap-1">
      <Badge className={ORDER_BADGE[order.status]}>
        {paidLate(order) ? "Cancelled" : STATUS[order.status]}
      </Badge>
      <MoneyBadges order={order} />
    </span>
  );
}

const STUCK_AFTER = 2 * 86_400_000;

export const countOf = (
  facets: OrderModel.facets,
  statuses: OrderModel.OrderStatus[],
) => statuses.reduce((sum, status) => sum + facets.status[status], 0);

export const isOverdue = (date: Date | string | null) =>
  date !== null && Date.now() - new Date(date).getTime() > STUCK_AFTER;

export function ParcelState({
  status,
}: {
  status: OrderModel.FulfillmentStatus;
}) {
  return (
    <span className="text-muted-foreground inline-flex items-center gap-1.5 text-sm whitespace-nowrap">
      <span aria-hidden className={`size-1.5 rounded-full ${DOT[status]}`} />
      {status === "CANCELLED" ? "Cancelled" : SHIPPING[status]}
    </span>
  );
}

export function ShippingState({
  fulfillments,
  shipping,
}: Pick<OrderModel.orderResult, "fulfillments" | "shipping">) {
  if (!shipping) {
    return <span className="text-muted-foreground">—</span>;
  }
  return (
    <span className="flex flex-wrap items-center gap-x-1.5">
      <ParcelState status={shipping} />
      {fulfillments.length > 1 ? (
        <span className="text-muted-foreground text-xs whitespace-nowrap tabular-nums">
          {fulfillments.length} parcels
        </span>
      ) : null}
    </span>
  );
}
