import type { SQL } from "drizzle-orm";
import {
  and,
  eq,
  exists,
  inArray,
  lt,
  min,
  ne,
  not,
  or,
  sql,
} from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  fulfillmentTable,
  orderItemInventoryTable,
  orderTable,
} from "../../../../drizzle/schema";
import * as OrderModel from "../model";

type ParcelScope = Pick<OrderModel.facetsQuery, "inventoryId" | "locationId">;

const leastAdvanced = sql<OrderModel.ShippingStatus>`${min(fulfillmentTable.status)}`;

const inScope = ({ inventoryId, locationId }: ParcelScope) =>
  and(
    locationId ? eq(fulfillmentTable.locationId, locationId) : undefined,
    inventoryId
      ? inArray(
          fulfillmentTable.id,
          new QueryBuilder()
            .select({ id: orderItemInventoryTable.fulfillmentId })
            .from(orderItemInventoryTable)
            .where(eq(orderItemInventoryTable.inventoryId, inventoryId)),
        )
      : undefined,
  );

const active = (scope: ParcelScope) =>
  and(ne(fulfillmentTable.status, "CANCELLED"), inScope(scope));

export const withParcels = (scope: ParcelScope) =>
  inArray(
    orderTable.id,
    new QueryBuilder()
      .select({ id: fulfillmentTable.orderId })
      .from(fulfillmentTable)
      .where(inScope(scope)),
  );

const hasParcel = (scope: ParcelScope, reached: SQL) =>
  exists(
    new QueryBuilder()
      .select({ id: fulfillmentTable.id })
      .from(fulfillmentTable)
      .where(
        and(
          eq(fulfillmentTable.orderId, orderTable.id),
          active(scope),
          reached,
        ),
      ),
  );

const STEPS = OrderModel.ShippingStatus.anyOf.map(({ const: step }) => step);

const runsOf = (steps: OrderModel.ShippingStatus[]) =>
  STEPS.flatMap((first, start) => {
    const before = STEPS[start - 1];
    if (!steps.includes(first) || (before && steps.includes(before))) {
      return [];
    }
    const gap = STEPS.slice(start).findIndex((step) => !steps.includes(step));
    return [
      {
        before,
        first,
        run: STEPS.slice(start, gap < 0 ? undefined : start + gap),
      },
    ];
  });

export const shippingAt = (
  scope: ParcelScope,
  steps: OrderModel.ShippingStatus[],
) =>
  scope.locationId
    ? hasParcel(scope, inArray(fulfillmentTable.status, steps))
    : leastAdvancedIn(scope, steps);

const leastAdvancedIn = (
  scope: ParcelScope,
  steps: OrderModel.ShippingStatus[],
) =>
  or(
    ...runsOf(steps).map(({ before, first, run }) =>
      and(
        hasParcel(scope, inArray(fulfillmentTable.status, run)),
        before && not(hasParcel(scope, lt(fulfillmentTable.status, first))),
      ),
    ),
  );

export const shippingPerOrder = (scope: ParcelScope) => {
  const reached = (step: OrderModel.ShippingStatus) =>
    (scope.locationId
      ? sql<boolean>`bool_or(${fulfillmentTable.status} = ${step})`
      : sql<boolean>`${leastAdvanced} = ${step}`
    ).as(step);
  return new QueryBuilder()
    .select({
      orderId: fulfillmentTable.orderId,
      PENDING: reached("PENDING"),
      PREPARED: reached("PREPARED"),
      SHIPPED: reached("SHIPPED"),
      DELIVERED: reached("DELIVERED"),
      givenAt:
        sql<Date | null>`max(${fulfillmentTable.createdAt}) filter (where ${fulfillmentTable.status} = 'PENDING')`.as(
          "givenAt",
        ),
    })
    .from(fulfillmentTable)
    .where(active(scope))
    .groupBy(fulfillmentTable.orderId)
    .as("shippingPerOrder");
};

export const reachedIn = (
  progress: ReturnType<typeof shippingPerOrder>,
  steps: OrderModel.ShippingStatus[],
) => or(...steps.map((step) => sql`${progress[step]}`));

export const shownShipping = (order: typeof orderTable) =>
  sql<OrderModel.ShippingStatus | null>`case when ${order.status} = 'PAID' then (${new QueryBuilder()
    .select({ shipping: leastAdvanced })
    .from(fulfillmentTable)
    .where(and(eq(fulfillmentTable.orderId, order.id), active({})))}) end`;
