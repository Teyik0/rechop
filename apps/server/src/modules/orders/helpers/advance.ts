import type { Tx } from "@rechop/server/lib/db";
import { and, eq, max, sql } from "drizzle-orm";
import { alias, QueryBuilder } from "drizzle-orm/pg-core";

import { fulfillmentTable, orderTable } from "../../../../drizzle/schema";
import { PREVIOUS_STEP } from "../constants";
import {
  FulfillmentNotFound,
  InvalidFulfillmentTransition,
  OrderNotFound,
  OrderNotPaid,
  PickupNotShipped,
} from "../errors";
import type * as OrderModel from "../model";
import { prepareStock } from "./parcels";
import { now } from "./queries";

const REACHED_AT = {
  PREPARED: "preparedAt",
  SHIPPED: "shippedAt",
  DELIVERED: "deliveredAt",
} as const;

const sibling = alias(fulfillmentTable, "sibling");

const afterShipped = (orderId: string) =>
  sql`greatest(clock_timestamp(), (${new QueryBuilder()
    .select({ last: max(sibling.shippedAt) })
    .from(sibling)
    .where(eq(sibling.orderId, orderId))}) + interval '1 millisecond')`;

const reachedAt = (
  step: OrderModel.fulfillmentStep["status"],
  orderId: string,
) => {
  if (step === "PREPARED") {
    return now;
  }
  return step === "SHIPPED"
    ? afterShipped(orderId)
    : sql`greatest(clock_timestamp(), ${fulfillmentTable.shippedAt})`;
};

export async function advanceFulfillment(
  tx: Tx,
  { id, fulfillmentId }: OrderModel.fulfillmentParams,
  step: OrderModel.fulfillmentStep,
) {
  const [order] = await tx
    .select({ status: orderTable.status, delivery: orderTable.delivery })
    .from(orderTable)
    .where(eq(orderTable.id, id))
    .for(step.status === "SHIPPED" ? "no key update" : "share");
  if (!order) {
    return new OrderNotFound();
  }
  const parcel = and(
    eq(fulfillmentTable.id, fulfillmentId),
    eq(fulfillmentTable.orderId, id),
  );
  const [current] = await tx
    .select({ status: fulfillmentTable.status })
    .from(fulfillmentTable)
    .where(parcel)
    .for("no key update");
  if (!current) {
    return new FulfillmentNotFound();
  }
  if (order.status !== "PAID") {
    return new OrderNotPaid();
  }
  const previous = PREVIOUS_STEP[order.delivery][step.status];
  if (!previous) {
    return new PickupNotShipped();
  }
  if (current.status !== previous) {
    return new InvalidFulfillmentTransition(
      current.status,
      step.status,
      previous,
    );
  }
  await tx
    .update(fulfillmentTable)
    .set({
      ...step,
      [REACHED_AT[step.status]]: reachedAt(step.status, id),
    })
    .where(parcel);
  if (step.status === "PREPARED") {
    await prepareStock(tx, fulfillmentId);
  }
}
