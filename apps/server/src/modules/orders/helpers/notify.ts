import type { Tx } from "@rechop/server/lib/db";
import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import type { SQL } from "drizzle-orm";
import { and, eq, getTableColumns, sql } from "drizzle-orm";
import { log } from "evlog";

import {
  fulfillmentTable,
  orderTable,
  storeTable,
  withdrawalTable,
} from "../../../../drizzle/schema";
import { sellerEmail } from "../../seller/helpers/email";
import { readSeller } from "../../seller/helpers/queries";
import type * as OrderModel from "../model";
import type { Sender } from "./order-emails";
import { sendConfirmed, sendShipped, sendWithdrawn } from "./order-emails";
import { find, now } from "./queries";
import {
  confirmationDue,
  confirmationUnsent,
  receiptDue,
  receiptUnsent,
  shippingDue,
  shippingUnsent,
} from "./unsent";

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

const readDue = (organizationId: string, due: SQL | undefined) =>
  withTenant(
    organizationId,
    async (tx) => {
      const [found] = await tx
        .select({ id: orderTable.id })
        .from(orderTable)
        .leftJoin(fulfillmentTable, eq(fulfillmentTable.orderId, orderTable.id))
        .where(due)
        .limit(1);
      const order = found && (await find(found, tx));
      const sender = order && (await senderOf(tx, order.storeId));
      return sender && { order, sender };
    },
    SNAPSHOT,
  );

export async function notifyConfirmed(
  organizationId: string,
  id: string,
  unsent = confirmationDue,
) {
  const own = eq(orderTable.id, id);
  try {
    const due = await readDue(organizationId, and(own, unsent));
    if (!due) {
      return true;
    }
    if (!(await sendConfirmed(due.order, due.sender))) {
      return false;
    }
    await withTenant(organizationId, (tx) =>
      tx
        .update(orderTable)
        .set({
          confirmedEmailAt: now,
          updatedAt: sql`${orderTable.updatedAt}`,
        })
        .where(and(own, confirmationUnsent)),
    );
    return true;
  } catch (error) {
    log.error({ message: "Order email not sent", id, error });
    return false;
  }
}

export async function notifyShipped(
  organizationId: string,
  { id, fulfillmentId }: OrderModel.fulfillmentParams,
  unsent = shippingDue,
) {
  const own = eq(fulfillmentTable.id, fulfillmentId);
  try {
    const due = await readDue(organizationId, and(own, unsent));
    if (!due) {
      return true;
    }
    if (!(await sendShipped(due.order, fulfillmentId, due.sender))) {
      return false;
    }
    await withTenant(organizationId, (tx) =>
      tx
        .update(fulfillmentTable)
        .set({
          shippedEmailAt: now,
          updatedAt: sql`${fulfillmentTable.updatedAt}`,
        })
        .where(and(own, shippingUnsent)),
    );
    return true;
  } catch (error) {
    log.error({ message: "Order email not sent", id, fulfillmentId, error });
    return false;
  }
}

export async function notifyWithdrawn(
  organizationId: string,
  id: string,
  unsent = receiptDue,
) {
  const own = eq(withdrawalTable.id, id);
  try {
    const due = await withTenant(
      organizationId,
      async (tx) => {
        const [withdrawal] = await tx
          .select({
            ...getTableColumns(withdrawalTable),
            orderNumber: orderTable.number,
            storeId: orderTable.storeId,
          })
          .from(withdrawalTable)
          .innerJoin(orderTable, eq(orderTable.id, withdrawalTable.orderId))
          .where(and(own, unsent));
        const from = withdrawal && (await senderOf(tx, withdrawal.storeId));
        return from && { from, withdrawal };
      },
      SNAPSHOT,
    );
    if (!due) {
      return true;
    }
    if (!(await sendWithdrawn(due.withdrawal, due.from))) {
      return false;
    }
    await withTenant(organizationId, (tx) =>
      tx
        .update(withdrawalTable)
        .set({ receiptEmailAt: now })
        .where(and(own, receiptUnsent)),
    );
    return true;
  } catch (error) {
    log.error({ message: "Withdrawal receipt not sent", id, error });
    return false;
  }
}
