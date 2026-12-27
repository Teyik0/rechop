import type { Tx } from "@rechop/server/lib/db";
import { currentTenant } from "@rechop/server/lib/db/tenant";
import { and, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";

import {
  customerTable,
  orderTable,
  userTable,
} from "../../../../drizzle/schema";

const verifiedAccount = (tx: Pick<Tx, "select">, email: string) =>
  tx
    .select({ id: userTable.id })
    .from(userTable)
    .where(and(eq(userTable.email, email), eq(userTable.emailVerified, true)));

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

export async function isKnown(tx: Pick<Tx, "select">, customerId: string) {
  const [sheet] = await tx
    .select({ userId: customerTable.userId, email: customerTable.email })
    .from(customerTable)
    .where(eq(customerTable.id, customerId));
  return Boolean(sheet?.userId ?? sheet?.email);
}

export async function openCustomer(tx: Tx, userId: string) {
  const held = await heldCustomer(tx, userId);
  if (held) {
    return held;
  }
  await tx
    .select({ id: userTable.id })
    .from(userTable)
    .where(eq(userTable.id, userId))
    .for("key share");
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

export async function knownBuyer(tx: Pick<Tx, "select">, email: string) {
  const [sheet] = await tx
    .select({ id: customerTable.id })
    .from(customerTable)
    .where(
      and(
        eq(customerTable.organizationId, currentTenant),
        or(
          eq(customerTable.email, email),
          eq(customerTable.userId, sql`(${verifiedAccount(tx, email)})`),
        ),
      ),
    )
    .orderBy(sql`${customerTable.email} is null`)
    .limit(1);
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

const sheetOfEmail = (email: string) =>
  and(
    eq(customerTable.organizationId, currentTenant),
    eq(customerTable.email, email),
  );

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
