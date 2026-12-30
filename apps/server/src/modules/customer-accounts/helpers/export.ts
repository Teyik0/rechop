import type { Tx } from "@rechop/server/lib/db";
import { desc, eq } from "drizzle-orm";

import { orderTable } from "../../../../drizzle/schema";
import { findMany, forShopper } from "../../orders/helpers/queries";

export const ordersOf = async (tx: Tx, customerId: string) => {
  const ids = await tx
    .select({ id: orderTable.id })
    .from(orderTable)
    .where(eq(orderTable.customerId, customerId))
    .orderBy(desc(orderTable.createdAt), desc(orderTable.id));
  const orders = await findMany(
    ids.map(({ id }) => id),
    tx,
  );
  return orders.map((order) => ({
    ...forShopper(order),
    disputed: order.disputed,
    lostAmount: order.lostAmount,
    buyer: { name: order.customer.name, email: order.customer.email },
    withdrawals: order.withdrawals.map(
      ({ email, handledAt, items, name, receivedAt }) => ({
        name,
        email,
        items,
        receivedAt,
        handledAt,
      }),
    ),
  }));
};
