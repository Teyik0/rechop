import type { Tx } from "@rechop/server/lib/db";
import { withTenant } from "@rechop/server/lib/db";
import { eq, sql } from "drizzle-orm";

import { subscriptionTable } from "../../../../drizzle/schema";
import { PAYMENT_READS } from "../../orders/constants";
import type { SubscriptionState } from "./stripe";
import { openBillingCustomer, readStripeSubscription } from "./stripe";

const version = sql<string>`${subscriptionTable}.xmin::text`;

export async function readSubscription(tx: Pick<Tx, "select">) {
  const [row] = await tx
    .select({
      version,
      stripeCustomerId: subscriptionTable.stripeCustomerId,
      stripeSubscriptionId: subscriptionTable.stripeSubscriptionId,
      plan: subscriptionTable.plan,
      status: subscriptionTable.status,
      periodEnd: subscriptionTable.periodEnd,
      cancelsAt: subscriptionTable.cancelsAt,
      nextPlan: subscriptionTable.nextPlan,
    })
    .from(subscriptionTable);
  return row;
}

async function addSubscription(
  tx: Pick<Tx, "insert">,
  stripeCustomerId: string,
) {
  await tx
    .insert(subscriptionTable)
    .values({ stripeCustomerId })
    .onConflictDoNothing();
}

async function syncSubscription(
  tx: Pick<Tx, "update">,
  state: SubscriptionState,
  seen: string,
) {
  const written = await tx
    .update(subscriptionTable)
    .set(state)
    .where(eq(version, seen))
    .returning({ organizationId: subscriptionTable.organizationId });
  return written.length > 0;
}

export async function billingCustomer(organizationId: string) {
  const known = await withTenant(organizationId, readSubscription);
  if (known) {
    return known.stripeCustomerId;
  }
  const { id } = await openBillingCustomer(organizationId);
  return await withTenant(organizationId, async (tx) => {
    await addSubscription(tx, id);
    return (await readSubscription(tx))?.stripeCustomerId ?? id;
  });
}

export async function followSubscription(
  organizationId: string,
  readsLeft = PAYMENT_READS,
): Promise<void> {
  if (readsLeft === 0) {
    throw new Error("The subscription kept changing while Stripe was read");
  }
  const seen = await withTenant(organizationId, readSubscription);
  if (!seen) {
    return;
  }
  const state = await readStripeSubscription(seen.stripeCustomerId);
  const written = await withTenant(organizationId, (tx) =>
    syncSubscription(tx, state, seen.version),
  );
  if (!written) {
    await followSubscription(organizationId, readsLeft - 1);
  }
}
