import { withTenant } from "@spice-world/server/lib/db";
import { lte, sql } from "drizzle-orm";

import { discountAttemptTable } from "../../../../drizzle/schema";
import { ATTEMPTS_PER_MINUTE } from "../constants";
import { DiscountAttemptsExceeded } from "../errors";

async function countAttempt(
  organizationId: string,
  by: keyof typeof ATTEMPTS_PER_MINUTE,
  id: string,
) {
  const fresh = sql`${discountAttemptTable.resetAt} <= now()`;
  const nextReset = sql`now() + interval '1 minute'`;
  const [attempt] = await withTenant(organizationId, (tx) =>
    tx
      .insert(discountAttemptTable)
      .values({ key: `${by}:${id}`, count: 1, resetAt: nextReset })
      .onConflictDoUpdate({
        target: discountAttemptTable.key,
        set: {
          count: sql`case when ${fresh} then 1 else ${discountAttemptTable.count} + 1 end`,
          resetAt: sql`case when ${fresh} then ${nextReset} else ${discountAttemptTable.resetAt} end`,
        },
      })
      .returning({ count: discountAttemptTable.count }),
  );
  return (attempt?.count ?? 0) > ATTEMPTS_PER_MINUTE[by]
    ? new DiscountAttemptsExceeded()
    : undefined;
}

export async function limitAttempts(
  organizationId: string,
  userId: string,
  ip?: string | null,
) {
  await withTenant(organizationId, (tx) =>
    tx
      .delete(discountAttemptTable)
      .where(lte(discountAttemptTable.resetAt, sql`now()`)),
  );
  return (
    (await countAttempt(organizationId, "user", userId)) ??
    (ip ? await countAttempt(organizationId, "ip", ip) : undefined)
  );
}
