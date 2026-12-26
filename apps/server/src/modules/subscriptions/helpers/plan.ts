import type { Tx } from "@rechop/server/lib/db";
import { ne } from "drizzle-orm";

import { subscriptionTable } from "../../../../drizzle/schema";
import type * as SubscriptionModel from "../model";

export async function planOf(
  tx: Pick<Tx, "select">,
): Promise<SubscriptionModel.plan> {
  const [paid] = await tx
    .select({ plan: subscriptionTable.plan })
    .from(subscriptionTable)
    .where(ne(subscriptionTable.status, "INACTIVE"));
  return paid?.plan ?? "FREE";
}
