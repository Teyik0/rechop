import * as OrderModel from "@rechop/server/modules/orders/model";

import type { SortOption } from "../../../../components/filters";
import { m } from "../../../../paraglide/messages";

export const PAGE_SIZE = 25;

export const NUMBER_SIGN = /^#/u;

export const PAID_STATUSES: OrderModel.OrderStatus[] = ["PAID", "REFUNDED"];

export const UNPAID_STATUSES: OrderModel.OrderStatus[] = [
  "PENDING",
  "CANCELLED",
];

export const STATUSES = [...PAID_STATUSES, ...UNPAID_STATUSES];

export const STATUS = {
  PENDING: m.orders_status_pending,
  PAID: m.orders_status_paid,
  CANCELLED: m.orders_status_not_paid,
  REFUNDED: m.orders_status_refunded,
} satisfies Record<OrderModel.OrderStatus, () => string>;

export const SHIPPING_STATUSES = OrderModel.ShippingStatus.anyOf.map(
  ({ const: s }) => s,
);

export type Subject = "order" | "orders" | "parcel";
type NameOf = (inputs: { what: Subject }) => string;

export const SHIPPING = {
  PENDING: m.orders_to_prepare,
  PREPARED: m.orders_to_ship,
  SHIPPED: m.orders_shipped,
  DELIVERED: m.orders_delivered,
} satisfies Record<OrderModel.ShippingStatus, NameOf>;

export const COLLECTED = {
  ...SHIPPING,
  PREPARED: m.orders_to_pick_up,
  DELIVERED: m.orders_picked_up,
} satisfies Record<OrderModel.ShippingStatus, NameOf>;

export const TABS = [
  "PENDING",
  "PREPARED",
  "PICKUP",
  "SHIPPED",
  "DELIVERED",
] as const;
export type Tab = (typeof TABS)[number];

export const TAB = { ...SHIPPING, PICKUP: COLLECTED.PREPARED } satisfies Record<
  Tab,
  NameOf
>;

export const STEPS = ["PENDING", "PREPARED", "SHIPPED"] as const;
export type Step = (typeof STEPS)[number];

export const NOTHING_AT = {
  PENDING: m.orders_nothing_to_prepare,
  PREPARED: m.orders_nothing_to_ship,
  PICKUP: m.orders_nothing_to_pick_up,
  SHIPPED: m.orders_nothing_shipped,
} satisfies Record<Step | "PICKUP", () => string>;

export const locationCookie = (organization: string) =>
  `orders_location_${organization}`;
export const ALL_LOCATIONS = "all";

export const PERIODS = {
  "1d": m.orders_period_1d,
  "7d": m.orders_period_7d,
  "30d": m.common_last_30_days,
  "90d": m.orders_period_90d,
  "365d": m.orders_period_365d,
} satisfies Record<OrderModel.OrderPeriod, () => string>;

export const PERIOD_KEYS = OrderModel.OrderPeriod.anyOf.map(
  ({ const: p }) => p,
);

export const sorts = () =>
  ({
    createdAt: m.orders_sort_date(),
    due: m.orders_sort_due(),
    totalAmount: m.common_total(),
  }) satisfies Record<NonNullable<OrderModel.getQuery["sortBy"]>, string>;

type OrderSort = SortOption<NonNullable<OrderModel.getQuery["sortBy"]>>;

export const dateSorts = (): OrderSort[] => [
  ["createdAt", "desc", m.common_sort_newest()],
  ["createdAt", "asc", m.common_sort_oldest()],
];

export const dueSorts = (): OrderSort[] => [
  ["due", "asc", m.orders_sort_urgent()],
  ["due", "desc", m.orders_sort_not_urgent()],
];

export const totalSorts = (): OrderSort[] => [
  ["totalAmount", "desc", m.common_sort_highest()],
  ["totalAmount", "asc", m.common_sort_lowest()],
];

export const FEE_NOTE = {
  PENDING: m.orders_fee_pending,
  PAID: m.orders_fee_paid,
  REFUNDED: m.orders_fee_refunded,
} satisfies Record<
  Exclude<OrderModel.OrderStatus, "CANCELLED">,
  (inputs: { amount: string }) => string
>;
