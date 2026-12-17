import type { Tx } from "@rechop/server/lib/db";
import { and, eq, sql } from "drizzle-orm";

import { fulfillmentTable, orderTable } from "../../../../drizzle/schema";
import { PREVIOUS_STEP } from "../constants";
import {
  FulfillmentNotFound,
  InvalidFulfillmentTransition,
  OrderNotFound,
  OrderNotPaid,
} from "../errors";
import type * as OrderModel from "../model";
import { prepareStock } from "./parcels";

const REACHED_AT = {
  PREPARED: "preparedAt",
  SHIPPED: "shippedAt",
  DELIVERED: "deliveredAt",
} as const;

export async function advanceFulfillment(
  tx: Tx,
  { id, fulfillmentId }: OrderModel.fulfillmentParams,
  step: OrderModel.fulfillmentStep,
) {
  const [order] = await tx
    .select({ status: orderTable.status })
    .from(orderTable)
    .where(eq(orderTable.id, id))
    .for("share");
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
  if (current.status !== PREVIOUS_STEP[step.status]) {
    return new InvalidFulfillmentTransition(current.status, step.status);
  }
  await tx
    .update(fulfillmentTable)
    .set({ ...step, [REACHED_AT[step.status]]: sql`CURRENT_TIMESTAMP` })
    .where(parcel);
  if (step.status === "PREPARED") {
    await prepareStock(tx, fulfillmentId);
  }
}
