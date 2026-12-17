import type { Tx } from "@rechop/server/lib/db";
import { and, eq, inArray, min, ne, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";

import { fulfillmentTable, orderTable } from "../../../../drizzle/schema";
import type * as FulfillmentModel from "../model";
import { contentsOf } from "./contents";

const active = ne(fulfillmentTable.status, "CANCELLED");

const leastAdvanced = sql<FulfillmentModel.ShippingStatus>`${min(fulfillmentTable.status)}`;

export const shippingOf = (order: Pick<typeof orderTable, "id">) =>
  sql<FulfillmentModel.ShippingStatus>`(${new QueryBuilder()
    .select({ shipping: leastAdvanced })
    .from(fulfillmentTable)
    .where(and(eq(fulfillmentTable.orderId, order.id), active))})`;

export const shippingPerOrder = new QueryBuilder()
  .select({
    orderId: fulfillmentTable.orderId,
    shipping: leastAdvanced.as("shipping"),
  })
  .from(fulfillmentTable)
  .where(active)
  .groupBy(fulfillmentTable.orderId)
  .as("shippingPerOrder");

export const shownShipping = (order: typeof orderTable) =>
  sql<FulfillmentModel.ShippingStatus | null>`case when ${order.status} = 'PAID' then ${shippingOf(order)} end`;

export const everPaid = inArray(orderTable.status, ["PAID", "REFUNDED"]);

export const parcelOptions = {
  columns: {
    orderId: false as const,
    locationId: false as const,
    organizationId: false as const,
  },
  with: {
    location: { columns: { id: true as const, name: true as const } },
  },
};

export const stockColumns = {
  columns: {
    fulfillmentId: true as const,
    inventoryId: true as const,
    quantity: true as const,
  },
};

export async function readFulfillments(tx: Tx, ids: string[]) {
  const rows = await tx.query.fulfillment.findMany({
    where: { id: { in: ids } },
    ...parcelOptions,
    with: {
      ...parcelOptions.with,
      order: {
        columns: {
          id: true,
          storeId: true,
          number: true,
          paidAt: true,
          shippingAddress: true,
        },
        extras: { shipping: shownShipping },
        with: {
          fulfillments: { columns: { id: true }, orderBy: { id: "asc" } },
          items: {
            columns: {
              id: true,
              parentId: true,
              productName: true,
              variantName: true,
              variantSku: true,
              quantity: true,
            },
            orderBy: { id: "asc" },
            with: { stock: stockColumns },
          },
        },
      },
    },
  });
  const byId = new Map(
    rows.map(
      ({
        order: { fulfillments, items, shippingAddress, ...order },
        ...row
      }) => [
        row.id,
        {
          ...row,
          items: contentsOf(items)(row.id),
          number: fulfillments.findIndex(({ id }) => id === row.id) + 1,
          parcels: fulfillments.length,
          order: {
            ...order,
            shipTo: shippingAddress && {
              name: shippingAddress.name,
              city: shippingAddress.city,
              postalCode: shippingAddress.postalCode,
              country: shippingAddress.country,
            },
          },
        },
      ],
    ),
  );
  return ids.flatMap((id) => byId.get(id) ?? []);
}
