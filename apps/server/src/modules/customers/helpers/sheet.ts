import type { Tx } from "@rechop/server/lib/db";
import { currentTenant } from "@rechop/server/lib/db/tenant";
import { and, desc, eq, isNotNull, isNull, sql } from "drizzle-orm";

import { customerTable, orderTable } from "../../../../drizzle/schema";

const sheetOfEmail = (email: string) =>
  and(
    eq(customerTable.organizationId, currentTenant),
    eq(customerTable.email, email),
  );

export async function hasAccount(tx: Pick<Tx, "select">, customerId: string) {
  const [sheet] = await tx
    .select({ provenAt: customerTable.emailVerifiedAt })
    .from(customerTable)
    .where(eq(customerTable.id, customerId));
  return Boolean(sheet?.provenAt);
}

export async function isKnown(tx: Pick<Tx, "select">, customerId: string) {
  const [sheet] = await tx
    .select({ email: customerTable.email })
    .from(customerTable)
    .where(eq(customerTable.id, customerId));
  return Boolean(sheet?.email);
}

export async function heldAccount(tx: Tx, customerId: string) {
  const [held] = await tx
    .select({ id: customerTable.id })
    .from(customerTable)
    .where(
      and(
        eq(customerTable.id, customerId),
        isNotNull(customerTable.emailVerifiedAt),
      ),
    )
    .for("key share");
  return held?.id;
}

export async function knownBuyer(tx: Pick<Tx, "select">, email: string) {
  const [sheet] = await tx
    .select({ id: customerTable.id })
    .from(customerTable)
    .where(sheetOfEmail(email));
  return sheet?.id;
}

export async function openGuest(tx: Tx, email: string) {
  const [sheet] = await tx
    .insert(customerTable)
    .values({ id: Bun.randomUUIDv7(), email })
    .onConflictDoUpdate({
      target: [customerTable.email, customerTable.organizationId],
      set: { email },
    })
    .returning({ id: customerTable.id });
  return sheet?.id;
}

export async function holdSheet(tx: Tx, email: string) {
  await tx
    .select({ id: customerTable.id })
    .from(customerTable)
    .where(sheetOfEmail(email))
    .for("no key update");
}

async function heldSheet(tx: Tx, email: string) {
  const [held] = await tx
    .select({
      id: customerTable.id,
      name: customerTable.name,
      emailVerifiedAt: customerTable.emailVerifiedAt,
    })
    .from(customerTable)
    .where(sheetOfEmail(email))
    .for("no key update");
  return held;
}

export async function proveCustomer(
  tx: Tx,
  { email, name }: { email: string; name?: string },
) {
  const found = await heldSheet(tx, email);
  if (!found) {
    const [opened] = await tx
      .insert(customerTable)
      .values({
        id: Bun.randomUUIDv7(),
        email,
        name,
        emailVerifiedAt: sql`now()`,
      })
      .onConflictDoNothing({
        target: [customerTable.email, customerTable.organizationId],
      })
      .returning({ id: customerTable.id, name: customerTable.name });
    if (opened) {
      return { ...opened, existed: false };
    }
  }
  const held = found ?? (await heldSheet(tx, email));
  if (!held) {
    throw new Error("The sheet of a proven email was not opened");
  }
  await tx
    .update(customerTable)
    .set({
      emailVerifiedAt: sql`coalesce(${customerTable.emailVerifiedAt}, now())`,
      ...(name !== undefined && { name }),
    })
    .where(eq(customerTable.id, held.id));
  return {
    id: held.id,
    name: name ?? held.name,
    existed: held.emailVerifiedAt !== null,
  };
}

export async function renameCustomer(tx: Tx, customerId: string, name: string) {
  const [renamed] = await tx
    .update(customerTable)
    .set({ name })
    .where(
      and(eq(customerTable.id, customerId), isNotNull(customerTable.email)),
    )
    .returning({ id: customerTable.id });
  return renamed;
}

export async function forgetCustomer(tx: Tx, customerId: string) {
  await tx
    .update(customerTable)
    .set({ email: null, name: null, emailVerifiedAt: null })
    .where(eq(customerTable.id, customerId));
}

export interface CustomerAt {
  customerId: string;
  storeId: string;
}

export const lastShippedTo = (
  tx: Pick<Tx, "select">,
  { storeId, customerId }: CustomerAt,
) =>
  tx
    .select({ shippingAddress: orderTable.shippingAddress })
    .from(orderTable)
    .where(
      and(
        eq(orderTable.storeId, storeId),
        eq(orderTable.customerId, customerId),
        isNull(orderTable.guestId),
        isNotNull(orderTable.shippingAddress),
      ),
    )
    .orderBy(desc(orderTable.createdAt))
    .limit(1);
