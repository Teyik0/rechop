import type * as OrderModel from "@spice-world/server/modules/orders/model";
import { Badge } from "@spice-world/ui/components/badge";

import { label } from "../../../../lib/format";

const ORDER_BADGE = {
  PENDING: "bg-warning/10 text-warning dark:bg-warning/20",
  PAID: "bg-success/10 text-success dark:bg-success/20",
  FULFILLED: "bg-primary/20 text-foreground",
  CANCELLED: "bg-muted text-muted-foreground",
  REFUNDED: "bg-destructive/10 text-destructive dark:bg-destructive/20",
} satisfies Record<OrderModel.OrderStatus, string>;

const SHIPPING = {
  PENDING: ["To ship", "bg-muted-foreground/60"],
  SHIPPED: ["Shipped", "bg-primary"],
  DELIVERED: ["Delivered", "bg-success"],
} satisfies Record<OrderModel.ShippingStatus, [string, string]>;

export function OrderStatusBadge({
  status,
}: {
  status: OrderModel.OrderStatus;
}) {
  return <Badge className={ORDER_BADGE[status]}>{label(status)}</Badge>;
}

const STUCK_AFTER = 2 * 86_400_000;
export const countAll = (facets: OrderModel.facets) =>
  Object.values(facets.status).reduce((a, b) => a + b, 0);

export const isOverdue = (date: Date | string | null) =>
  date !== null && Date.now() - new Date(date).getTime() > STUCK_AFTER;

export const isShippable = (status: OrderModel.OrderStatus) =>
  status === "PAID" || status === "FULFILLED";

export function ShippingState({
  status,
  shippingStatus,
}: Pick<OrderModel.orderResult, "status" | "shippingStatus">) {
  if (!isShippable(status)) {
    return null;
  }
  const [text, dot] = SHIPPING[shippingStatus];
  return (
    <span className="text-muted-foreground inline-flex items-center gap-1.5 text-sm whitespace-nowrap">
      <span aria-hidden className={`size-1.5 rounded-full ${dot}`} />
      {text}
    </span>
  );
}
