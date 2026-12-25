import type { Tx } from "@rechop/server/lib/db";
import { SNAPSHOT, withTenant } from "@rechop/server/lib/db";
import type { SQL } from "drizzle-orm";
import { and, eq, getTableColumns, isNull, min, sql } from "drizzle-orm";
import { log } from "evlog";

import {
  fulfillmentTable,
  orderTable,
  storeDomainTable,
  storeTable,
  withdrawalTable,
} from "../../../../drizzle/schema";
import { readText } from "../../legal-texts/helpers/queries";
import { readHours } from "../../locations/helpers/pickup";
import { sellerEmail } from "../../seller/helpers/email";
import { currentSeller, sellerOf } from "../../seller/helpers/queries";
import type * as OrderModel from "../model";
import type { Sender } from "./order-emails";
import {
  sendConfirmed,
  sendReady,
  sendShipped,
  sendWithdrawn,
} from "./order-emails";
import { find, now } from "./queries";
import {
  confirmationDue,
  confirmationUnsent,
  parcelDue,
  receiptDue,
  receiptUnsent,
} from "./unsent";

async function senderOf(tx: Tx, storeId: string): Promise<Sender | undefined> {
  const [store] = await tx
    .select({
      name: storeTable.name,
      replyTo: storeTable.contactEmail,
      host: min(storeDomainTable.host),
    })
    .from(storeTable)
    .leftJoin(storeDomainTable, eq(storeDomainTable.storeId, storeTable.id))
    .where(eq(storeTable.id, storeId))
    .groupBy(storeTable.id);
  return (
    store && {
      ...store,
      replyTo: store.replyTo ?? sellerEmail(await currentSeller(tx)),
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
      return (
        sender && {
          order,
          sender,
          hours:
            order.delivery.method === "PICKUP"
              ? await readHours(tx, order.delivery.locationId)
              : null,
        }
      );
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
    const { termsId } = due.order;
    const contract = await withTenant(
      organizationId,
      async (tx) => ({
        seller: await sellerOf(tx, id),
        terms: termsId ? await readText(tx, termsId) : undefined,
      }),
      SNAPSHOT,
    );
    if (!(await sendConfirmed(due.order, due.sender, contract))) {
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

export async function notifyParcel(
  organizationId: string,
  { id, fulfillmentId }: OrderModel.fulfillmentParams,
  unsent = parcelDue,
) {
  const own = eq(fulfillmentTable.id, fulfillmentId);
  try {
    const due = await readDue(organizationId, and(own, unsent));
    if (!due) {
      return true;
    }
    const { hours, order, sender } = due;
    const sent =
      order.delivery.method === "PICKUP"
        ? await sendReady(order, fulfillmentId, sender, hours)
        : await sendShipped(order, fulfillmentId, sender);
    if (!sent) {
      return false;
    }
    await withTenant(organizationId, (tx) =>
      tx
        .update(fulfillmentTable)
        .set({
          emailedAt: now,
          updatedAt: sql`${fulfillmentTable.updatedAt}`,
        })
        .where(and(own, isNull(fulfillmentTable.emailedAt))),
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
        if (!withdrawal) {
          return;
        }
        const items = await tx.query.withdrawalItem.findMany({
          columns: { orderItemId: true, quantity: true },
          where: { withdrawalId: id },
          orderBy: { orderItemId: "asc" },
          with: {
            line: {
              columns: {
                giftOf: true,
                productName: true,
                quantity: true,
                variantName: true,
              },
              with: {
                children: {
                  columns: {
                    productName: true,
                    quantity: true,
                    variantName: true,
                  },
                  orderBy: { id: "asc" },
                },
              },
            },
          },
        });
        const from = await senderOf(tx, withdrawal.storeId);
        return from && { from, withdrawal: { ...withdrawal, items } };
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
