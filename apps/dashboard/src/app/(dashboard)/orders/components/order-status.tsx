import type * as OrderModel from "@rechop/server/modules/orders/model";
import { Badge } from "@rechop/ui/components/badge";

import { formatShopDay } from "../../../../lib/format";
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

type Order = Pick<
  OrderModel.orderResult,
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

export const unsentEmails = ({
  fulfillments,
  notEmailed,
  withdrawals,
}: Pick<Order, "fulfillments" | "notEmailed" | "withdrawals">) => [
  ...(notEmailed ? ["its confirmation"] : []),
  ...fulfillments.flatMap((parcel, index) =>
    parcel.notEmailed
      ? [
          fulfillments.length > 1
            ? `the tracking number of parcel ${index + 1}`
            : "its tracking number",
        ]
      : [],
  ),
  ...(withdrawals.some((withdrawal) => withdrawal.notEmailed)
    ? ["the receipt of their withdrawal"]
    : []),
];

const WARNING = ORDER_BADGE.PENDING;
const ALERT = ORDER_BADGE.REFUNDED;

const withdrawalAlert = ({ fulfillments, withdrawals }: Order) => {
  const [due] = withdrawals.filter(({ open }) => open);
  if (!due) {
    return ["Withdrawal", ORDER_BADGE.CANCELLED] as const;
  }
  const late =
    new Date(due.refundBy).getTime() < Date.now() &&
    !fulfillments.some(({ shippedAt }) => shippedAt);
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
