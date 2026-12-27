import type { Tx } from "@rechop/server/lib/db";
import { currentTenant } from "@rechop/server/lib/db/tenant";
import { and, eq, isNotNull, ne } from "drizzle-orm";

import {
  customerIdentityTable,
  customerTable,
} from "../../../../drizzle/schema";
import { proveCustomer, renameCustomer } from "../../customers/helpers/sheet";
import { closeGoogleSessions } from "./sessions";

const ofGoogle = (subject: string) =>
  and(
    eq(customerIdentityTable.organizationId, currentTenant),
    eq(customerIdentityTable.provider, "google"),
    eq(customerIdentityTable.subject, subject),
  );

const googleOf = (customerId: string) =>
  and(
    eq(customerIdentityTable.customerId, customerId),
    eq(customerIdentityTable.provider, "google"),
  );

export async function sheetOfGoogle(tx: Pick<Tx, "select">, subject: string) {
  const [linked] = await tx
    .select({ customerId: customerTable.id, email: customerTable.email })
    .from(customerIdentityTable)
    .innerJoin(
      customerTable,
      eq(customerTable.id, customerIdentityTable.customerId),
    )
    .where(and(ofGoogle(subject), isNotNull(customerTable.emailVerifiedAt)));
  return linked?.email
    ? { customerId: linked.customerId, email: linked.email }
    : undefined;
}

export async function linkGoogle(tx: Tx, customerId: string, subject: string) {
  const [held] = await tx
    .select({ customerId: customerIdentityTable.customerId })
    .from(customerIdentityTable)
    .where(ofGoogle(subject))
    .for("update");
  if (held) {
    return false;
  }
  const [replaced] = await tx
    .delete(customerIdentityTable)
    .where(
      and(googleOf(customerId), ne(customerIdentityTable.subject, subject)),
    )
    .returning({ customerId: customerIdentityTable.customerId });
  if (replaced) {
    await closeGoogleSessions(tx, customerId);
  }
  const [linked] = await tx
    .insert(customerIdentityTable)
    .values({ customerId, provider: "google", subject })
    .onConflictDoNothing()
    .returning({ customerId: customerIdentityTable.customerId });
  return linked !== undefined;
}

export async function joinSheet(
  tx: Tx,
  { email, name, subject }: { email: string; name?: string; subject: string },
) {
  const sheet = await proveCustomer(tx, { email });
  if (!sheet.name && name) {
    await renameCustomer(tx, sheet.id, name);
  }
  return {
    customerId: sheet.id,
    linked: await linkGoogle(tx, sheet.id, subject),
  };
}

export async function unlinkGoogle(tx: Tx, customerId: string) {
  const [unlinked] = await tx
    .delete(customerIdentityTable)
    .where(googleOf(customerId))
    .returning({ customerId: customerIdentityTable.customerId });
  return unlinked !== undefined;
}

export const identitiesOf = (tx: Pick<Tx, "select">, customerId: string) =>
  tx
    .select({
      provider: customerIdentityTable.provider,
      subject: customerIdentityTable.subject,
      linkedAt: customerIdentityTable.createdAt,
    })
    .from(customerIdentityTable)
    .where(eq(customerIdentityTable.customerId, customerId));
