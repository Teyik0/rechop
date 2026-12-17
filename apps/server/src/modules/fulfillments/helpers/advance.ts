import type { Tx } from "@rechop/server/lib/db";
import { eq, sql } from "drizzle-orm";

import { fulfillmentTable, orderTable } from "../../../../drizzle/schema";
import { PREVIOUS_STATUS } from "../constants";
import {
  FulfillmentNotFound,
  InvalidFulfillmentTransition,
  OrderNotPaid,
} from "../errors";
import type * as FulfillmentModel from "../model";
import { prepareStock } from "./stock";

const REACHED_AT = {
  PREPARED: "preparedAt",
  SHIPPED: "shippedAt",
  DELIVERED: "deliveredAt",
} as const;

export async function advanceFulfillment(
  tx: Tx,
  id: string,
  step: FulfillmentModel.patchBody,
) {
  const [found] = await tx
    .select({ orderId: fulfillmentTable.orderId })
    .from(fulfillmentTable)
    .where(eq(fulfillmentTable.id, id));
  if (!found) {
    return new FulfillmentNotFound();
  }
  const [order] = await tx
    .select({ status: orderTable.status })
    .from(orderTable)
    .where(eq(orderTable.id, found.orderId))
    .for("share");
  const [current] = await tx
    .select({ status: fulfillmentTable.status })
    .from(fulfillmentTable)
    .where(eq(fulfillmentTable.id, id))
    .for("no key update");
  if (!(order && current)) {
    return new FulfillmentNotFound();
  }
  if (order.status !== "PAID") {
    return new OrderNotPaid();
  }
  if (current.status !== PREVIOUS_STATUS[step.status]) {
    return new InvalidFulfillmentTransition(current.status, step.status);
  }
  await tx
    .update(fulfillmentTable)
    .set({ ...step, [REACHED_AT[step.status]]: sql`CURRENT_TIMESTAMP` })
    .where(eq(fulfillmentTable.id, id));
  if (step.status === "PREPARED") {
    await prepareStock(tx, id);
  }
}
