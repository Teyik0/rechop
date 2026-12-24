import type { Tx } from "@rechop/server/lib/db";
import { currentTenant } from "@rechop/server/lib/db/tenant";
import { and, desc, eq, isNotNull } from "drizzle-orm";

import {
  customerTable,
  orderTable,
  userTable,
} from "../../../../drizzle/schema";

const sheetOf = (userId: string) =>
  and(
    eq(customerTable.organizationId, currentTenant),
    eq(customerTable.userId, userId),
  );

export async function customerOf(tx: Pick<Tx, "select">, userId: string) {
  const [customer] = await tx
    .select({ id: customerTable.id })
    .from(customerTable)
    .where(sheetOf(userId));
  return customer?.id;
}

export async function buyerOf(tx: Pick<Tx, "select">, userId: string) {
  const [buyer] = await tx
    .select({
      customerId: customerTable.id,
      name: userTable.name,
      email: userTable.email,
    })
    .from(customerTable)
    .innerJoin(userTable, eq(userTable.id, customerTable.userId))
    .where(sheetOf(userId));
  return buyer;
}

export async function hasAccount(tx: Pick<Tx, "select">, customerId: string) {
  const [sheet] = await tx
    .select({ userId: customerTable.userId })
    .from(customerTable)
    .where(eq(customerTable.id, customerId));
  return Boolean(sheet?.userId);
}

export async function openCustomer(tx: Tx, userId: string) {
  const held = await heldCustomer(tx, userId);
  if (held) {
    return held;
  }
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
    .where(sheetOf(userId))
    .for("key share");
  return held?.id;
}

export async function sheetFor(
  tx: Tx,
  userId: string,
  { opens, holds }: { opens: boolean; holds: boolean },
) {
  if (opens) {
    return await openCustomer(tx, userId);
  }
  return holds ? await heldCustomer(tx, userId) : await customerOf(tx, userId);
}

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
        isNotNull(orderTable.shippingAddress),
      ),
    )
    .orderBy(desc(orderTable.createdAt))
    .limit(1);
