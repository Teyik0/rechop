import * as OrderModel from "@spice-world/server/modules/orders/model";

import type { SortOption } from "../../../components/filters";

export const PAGE_SIZE = 25;

export const NUMBER_SIGN = /^#/u;

export const STATUSES = OrderModel.OrderStatus.anyOf.map(({ const: s }) => s);

export const SHIPPING_STATUSES = OrderModel.ShippingStatus.anyOf.map(
  ({ const: s }) => s,
);

export const SHIPPING = {
  PENDING: "Not Shipped",
  SHIPPED: "Shipped",
  DELIVERED: "Delivered",
} satisfies Record<OrderModel.ShippingStatus, string>;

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
  totalAmount: "Total",
} satisfies Record<NonNullable<OrderModel.getQuery["sortBy"]>, string>;

type OrderSort = SortOption<NonNullable<OrderModel.getQuery["sortBy"]>>;

export const DATE_SORTS: OrderSort[] = [
  ["createdAt", "desc", "Newest First"],
  ["createdAt", "asc", "Oldest First"],
];

export const TOTAL_SORTS: OrderSort[] = [
  ["totalAmount", "desc", "Highest First"],
  ["totalAmount", "asc", "Lowest First"],
];
