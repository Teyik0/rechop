import type { Tx } from "@rechop/server/lib/db";
import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import type { SQL } from "drizzle-orm";
import { and, eq, sql } from "drizzle-orm";
import { log } from "evlog";

import {
  fulfillmentTable,
  orderTable,
  storeTable,
} from "../../../../drizzle/schema";
import { sellerEmail } from "../../seller/helpers/email";
import { readSeller } from "../../seller/helpers/queries";
import type * as OrderModel from "../model";
import type { Sender } from "./order-emails";
import { sendConfirmed, sendShipped } from "./order-emails";
import { find, now } from "./queries";
import { confirmationUnsent, shippingUnsent } from "./unsent";

async function senderOf(tx: Tx, storeId: string): Promise<Sender | undefined> {
  const [store] = await tx
    .select({ name: storeTable.name, replyTo: storeTable.contactEmail })
    .from(storeTable)
    .where(eq(storeTable.id, storeId));
  return (
    store && {
      ...store,
      replyTo: store.replyTo ?? sellerEmail(await readSeller(tx)),
    }
  );
}

const readUnsent = (organizationId: string, unsent: SQL | undefined) =>
  withTenant(
    organizationId,
    async (tx) => {
      const [due] = await tx
        .select({ id: orderTable.id })
        .from(orderTable)
        .leftJoin(fulfillmentTable, eq(fulfillmentTable.orderId, orderTable.id))
        .where(unsent)
        .limit(1);
      const order = due && (await find(due, tx));
      const sender = order && (await senderOf(tx, order.storeId));
      return sender && { order, sender };
    },
    SNAPSHOT,
  );

export async function notifyConfirmed(organizationId: string, id: string) {
  const unsent = and(eq(orderTable.id, id), confirmationUnsent);
  try {
    const due = await readUnsent(organizationId, unsent);
    if (due && (await sendConfirmed(due.order, due.sender))) {
      await withTenant(organizationId, (tx) =>
        tx
          .update(orderTable)
          .set({
            confirmedEmailAt: now,
            updatedAt: sql`${orderTable.updatedAt}`,
          })
          .where(unsent),
      );
    }
  } catch (error) {
    log.error({ message: "Order email not sent", id, error });
  }
}

export async function notifyShipped(
  organizationId: string,
  { id, fulfillmentId }: OrderModel.fulfillmentParams,
) {
  const unsent = and(eq(fulfillmentTable.id, fulfillmentId), shippingUnsent);
  try {
    const due = await readUnsent(organizationId, unsent);
    if (due && (await sendShipped(due.order, fulfillmentId, due.sender))) {
      await withTenant(organizationId, (tx) =>
        tx
          .update(fulfillmentTable)
          .set({
            shippedEmailAt: now,
            updatedAt: sql`${fulfillmentTable.updatedAt}`,
          })
          .where(unsent),
      );
    }
  } catch (error) {
    log.error({ message: "Order email not sent", id, fulfillmentId, error });
  }
}
