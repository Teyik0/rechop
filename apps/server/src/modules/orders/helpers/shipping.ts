import { and, eq, inArray, min, ne, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import {
  fulfillmentTable,
  orderItemInventoryTable,
  orderTable,
} from "../../../../drizzle/schema";
import type * as OrderModel from "../model";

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

export const withParcels = ({
  shipping,
  ...scope
}: ParcelScope & Pick<OrderModel.facetsQuery, "shipping">) =>
  inArray(
    orderTable.id,
    new QueryBuilder()
      .select({ id: fulfillmentTable.orderId })
      .from(fulfillmentTable)
      .where(
        and(
          inScope(scope),
          shipping && inArray(fulfillmentTable.status, shipping),
        ),
      ),
  );

export const shippingOf = (
  order: Pick<typeof orderTable, "id">,
  scope: ParcelScope = {},
) =>
  sql<OrderModel.ShippingStatus>`(${new QueryBuilder()
    .select({ shipping: leastAdvanced })
    .from(fulfillmentTable)
    .where(and(eq(fulfillmentTable.orderId, order.id), active(scope)))})`;

export const shippingPerOrder = (scope: ParcelScope) =>
  new QueryBuilder()
    .select({
      orderId: fulfillmentTable.orderId,
      shipping: leastAdvanced.as("shipping"),
    })
    .from(fulfillmentTable)
    .where(active(scope))
    .groupBy(fulfillmentTable.orderId)
    .as("shippingPerOrder");

export const shownShipping = (order: typeof orderTable) =>
  sql<OrderModel.ShippingStatus | null>`case when ${order.status} = 'PAID' then ${shippingOf(order)} end`;
