import type { Tx } from "@rechop/server/lib/db";
import { and, desc, eq } from "drizzle-orm";

import { customerTable, orderTable } from "../../../../drizzle/schema";

export async function customerOf(tx: Pick<Tx, "select">, userId: string) {
  const [customer] = await tx
    .select({ id: customerTable.id })
    .from(customerTable)
    .where(eq(customerTable.userId, userId));
  return customer?.id;
}

export async function openCustomer(tx: Tx, userId: string) {
  const [opened] = await tx
    .insert(customerTable)
    .values({ id: Bun.randomUUIDv7(), userId })
    .onConflictDoNothing({
      target: [customerTable.organizationId, customerTable.userId],
    })
    .returning({ id: customerTable.id });
  return opened?.id ?? (await heldCustomer(tx, userId));
}

async function heldCustomer(tx: Tx, userId: string) {
  const [held] = await tx
    .select({ id: customerTable.id })
    .from(customerTable)
    .where(eq(customerTable.userId, userId))
    .for("key share");
  return held?.id;
}

export const sheetFor = async (tx: Tx, userId: string, writes: boolean) =>
  writes ? await openCustomer(tx, userId) : await heldCustomer(tx, userId);

export const lastShippedTo = (
  tx: Pick<Tx, "select">,
  { storeId, customerId }: { storeId: string; customerId: string },
) =>
  tx
    .select({ shippingAddress: orderTable.shippingAddress })
    .from(orderTable)
    .where(
      and(
        eq(orderTable.storeId, storeId),
        eq(orderTable.customerId, customerId),
      ),
    )
    .orderBy(desc(orderTable.createdAt))
    .limit(1);
