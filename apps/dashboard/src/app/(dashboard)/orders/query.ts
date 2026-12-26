import * as OrderModel from "@rechop/server/modules/orders/model";
import { uuid } from "@rechop/server/modules/shared";
import type { UnwrapSchema } from "elysia";
import { t } from "elysia";

import type { Step, Tab } from "./constants";
import { ALL_LOCATIONS, PAGE_SIZE, PAID_STATUSES, STEPS } from "./constants";

const SHIPPED_TO: OrderModel.DeliveryMethod[] = ["HOME", "RELAY"];

export const ordersQuery = t.Object(
  {
    ...t.Omit(OrderModel.getQuery, ["skip", "take", "storeId"]).properties,
    locationId: t.Optional(t.Union([uuid, t.Literal(ALL_LOCATIONS)])),
    shipping: t.Optional(OrderModel.ShippingStatus),
  },
  { additionalProperties: false },
);
export type OrdersQuery = UnwrapSchema<typeof ordersQuery>;

export const isBare = (query: OrdersQuery) =>
  Object.values(query).every((value) => value === undefined);

export const stepOf = ({
  shipping,
  status,
}: Pick<OrdersQuery, "shipping" | "status">): Step | undefined =>
  status ? undefined : STEPS.find((step) => step === shipping);

export const pickupOnly = ({ delivery }: Pick<OrdersQuery, "delivery">) =>
  delivery?.length ? delivery.every((method) => method === "PICKUP") : false;

export const tabOf = ({
  delivery,
  shipping,
}: Pick<OrdersQuery, "delivery" | "shipping">): Tab | undefined =>
  shipping === "PREPARED" && pickupOnly({ delivery }) ? "PICKUP" : shipping;

export const tabQuery = (tab: Tab | undefined) =>
  tab === "PICKUP"
    ? { delivery: ["PICKUP" as const], shipping: "PREPARED" as const }
    : { delivery: undefined, shipping: tab };

export const shownStatuses = ({
  q,
  status,
  withdrawal,
}: Pick<OrdersQuery, "q" | "status" | "withdrawal">) =>
  status ?? (q || withdrawal ? undefined : PAID_STATUSES);

export const locationOf = ({ locationId }: Pick<OrdersQuery, "locationId">) =>
  locationId === ALL_LOCATIONS ? undefined : locationId;

export const shippedTo = ({ delivery }: Pick<OrdersQuery, "delivery">) =>
  delivery ?? SHIPPED_TO;

export const listOf = (query: OrdersQuery) => {
  const { shipping, status } = query;
  return {
    ...query,
    ...(stepOf(query) && {
      sortBy:
        shipping === "SHIPPED" ? ("createdAt" as const) : ("due" as const),
      sortDir: shipping === "SHIPPED" ? ("desc" as const) : ("asc" as const),
    }),
    delivery: shipping === "PREPARED" ? shippedTo(query) : undefined,
    locationId: locationOf(query),
    shipping: shipping && [shipping],
    status: shipping ? status : shownStatuses(query),
    take: PAGE_SIZE,
  } satisfies OrderModel.getQuery;
};

export type Listed = ReturnType<typeof listOf>;

export const pageQuery = (listed: Listed, index = 0) => ({
  ...listed,
  skip: index * PAGE_SIZE,
});

export const facetsOf = (query: OrdersQuery) =>
  ({
    q: query.q,
    customerId: query.customerId,
    discountId: query.discountId,
    inventoryId: query.inventoryId,
    locationId: locationOf(query),
    period: query.period,
    withdrawal: query.withdrawal,
    status: query.shipping && query.status,
  }) satisfies OrderModel.facetsQuery;
