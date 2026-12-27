import type { Tx } from "@rechop/server/lib/db";
import { currentTenant } from "@rechop/server/lib/db/tenant";
import { and, eq, isNotNull, sql } from "drizzle-orm";

import {
  customerIdentityTable,
  customerTable,
  organizationTable,
} from "../../../../drizzle/schema";
import {
  holdSheet,
  proveCustomer,
  renameCustomer,
} from "../../customers/helpers/sheet";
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

async function claimGoogle(tx: Pick<Tx, "select">, subject: string) {
  const [claimed] = await tx
    .select({
      lock: sql`pg_advisory_xact_lock(hashtextextended('customer-google:' || ${organizationTable.id} || ':' || ${subject}, 0))::text`,
    })
    .from(organizationTable)
    .where(eq(organizationTable.id, currentTenant));
  if (!claimed) {
    throw new Error("A Google account is claimed outside a merchant");
  }
}

export async function linkGoogle(tx: Tx, customerId: string, subject: string) {
  await claimGoogle(tx, subject);
  const [held] = await tx
    .select({ customerId: customerIdentityTable.customerId })
    .from(customerIdentityTable)
    .where(ofGoogle(subject))
    .for("update");
  if (held) {
    return held.customerId === customerId ? "kept" : "taken";
  }
  const [replaced] = await tx
    .delete(customerIdentityTable)
    .where(googleOf(customerId))
    .returning({ customerId: customerIdentityTable.customerId });
  if (replaced) {
    await closeGoogleSessions(tx, customerId);
  }
  await tx
    .insert(customerIdentityTable)
    .values({ customerId, provider: "google", subject });
  return "linked";
}

async function joinSheet(
  tx: Tx,
  { email, name, subject }: { email: string; name?: string; subject: string },
) {
  const sheet = await proveCustomer(tx, { email });
  if (!sheet.name && name) {
    await renameCustomer(tx, sheet.id, name);
  }
  return {
    customerId: sheet.id,
    link: await linkGoogle(tx, sheet.id, subject),
  };
}

export async function sheetByGoogle(
  tx: Tx,
  account: { email: string; name?: string; subject: string },
  linked: { customerId: string; email: string } | undefined,
) {
  if (!linked) {
    const joined = await joinSheet(tx, account);
    return joined.link === "taken" ? undefined : joined;
  }
  await holdSheet(tx, linked.email);
  await claimGoogle(tx, account.subject);
  const still = await sheetOfGoogle(tx, account.subject);
  return still?.customerId === linked.customerId
    ? { customerId: linked.customerId, link: "kept" as const }
    : undefined;
}

export async function unlinkGoogle(tx: Tx, customerId: string) {
  await tx.delete(customerIdentityTable).where(googleOf(customerId));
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
