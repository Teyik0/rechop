import * as OrderModel from "@rechop/server/modules/orders/model";

import type { SortOption } from "../../../components/filters";

export const PAGE_SIZE = 25;

export const NUMBER_SIGN = /^#/u;

export const PAID_STATUSES: OrderModel.OrderStatus[] = ["PAID", "REFUNDED"];

export const UNPAID_STATUSES: OrderModel.OrderStatus[] = [
  "PENDING",
  "CANCELLED",
];

export const STATUSES = [...PAID_STATUSES, ...UNPAID_STATUSES];

export const STATUS = {
  PENDING: "Awaiting Payment",
  PAID: "Paid",
  CANCELLED: "Not Paid",
  REFUNDED: "Refunded",
} satisfies Record<OrderModel.OrderStatus, string>;

export const SHIPPING_STATUSES = OrderModel.ShippingStatus.anyOf.map(
  ({ const: s }) => s,
);

export const SHIPPING = {
  PENDING: "To Prepare",
  PREPARED: "To Ship",
  SHIPPED: "Shipped",
  DELIVERED: "Delivered",
} satisfies Record<OrderModel.ShippingStatus, string>;

export const COLLECTED = {
  ...SHIPPING,
  PREPARED: "To Pick Up",
  DELIVERED: "Picked Up",
} satisfies Record<OrderModel.ShippingStatus, string>;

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
  string
>;

export const STEPS = ["PENDING", "PREPARED", "SHIPPED"] as const;
export type Step = (typeof STEPS)[number];

export const NOTHING_AT = {
  PENDING: "Nothing to prepare",
  PREPARED: "Nothing to ship",
  PICKUP: "Nothing to pick up",
  SHIPPED: "Nothing on its way",
} satisfies Record<Step | "PICKUP", string>;

export const LOCATION_COOKIE = "orders_location";
export const ALL_LOCATIONS = "all";

export const PERIODS = {
  "1d": "Last 24 Hours",
  "7d": "Last 7 Days",
  "30d": "Last 30 Days",
  "90d": "Last 90 Days",
  "365d": "Last 12 Months",
} satisfies Record<OrderModel.OrderPeriod, string>;

export const PERIOD_KEYS = OrderModel.OrderPeriod.anyOf.map(
  ({ const: p }) => p,
);

export const SORTS = {
  createdAt: "Date",
  due: "Due",
  totalAmount: "Total",
} satisfies Record<NonNullable<OrderModel.getQuery["sortBy"]>, string>;

type OrderSort = SortOption<NonNullable<OrderModel.getQuery["sortBy"]>>;

export const DATE_SORTS: OrderSort[] = [
  ["createdAt", "desc", "Newest First"],
  ["createdAt", "asc", "Oldest First"],
];

export const DUE_SORTS: OrderSort[] = [
  ["due", "asc", "Most Urgent First"],
  ["due", "desc", "Least Urgent First"],
];

export const TOTAL_SORTS: OrderSort[] = [
  ["totalAmount", "desc", "Highest First"],
  ["totalAmount", "asc", "Lowest First"],
];

export const FEE_NOTE: Record<OrderModel.OrderStatus, string> = {
  PENDING: ", taken by Stripe once paid.",
  PAID: ", taken by Stripe from the payment.",
  REFUNDED: ", kept on the refund.",
  CANCELLED: "",
};
