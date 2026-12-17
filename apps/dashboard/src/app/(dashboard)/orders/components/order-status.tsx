import type * as FulfillmentModel from "@rechop/server/modules/fulfillments/model";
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
} satisfies Record<FulfillmentModel.FulfillmentStatus, string>;

export function OrderStatusBadge({
  status,
}: {
  status: OrderModel.OrderStatus;
}) {
  return <Badge className={ORDER_BADGE[status]}>{STATUS[status]}</Badge>;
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
  status: FulfillmentModel.FulfillmentStatus;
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
