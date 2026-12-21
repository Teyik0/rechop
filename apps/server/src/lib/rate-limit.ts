import { db } from "@rechop/server/lib/db";
import { lte, sql } from "drizzle-orm";

import { rateLimitTable } from "../../drizzle/schema";

export const LIMITS = {
  "discount:user": { max: 10, period: "1 minute" },
  "discount:ip": { max: 30, period: "1 minute" },
  "chat:organization": { max: 100, period: "24 hours" },
  "chat:platform": { max: 1000, period: "24 hours" },
} as const;

export async function overLimit(limit: keyof typeof LIMITS, id = "") {
  const { max, period } = LIMITS[limit];
  await db
    .delete(rateLimitTable)
    .where(lte(rateLimitTable.resetAt, sql`now()`));
  const ended = sql`${rateLimitTable.resetAt} <= now()`;
  const nextReset = sql`now() + ${period}::interval`;
  const [window] = await db
    .insert(rateLimitTable)
    .values({ key: `${limit}:${id}`, count: 1, resetAt: nextReset })
    .onConflictDoUpdate({
      target: rateLimitTable.key,
      set: {
        count: sql`case when ${ended} then 1 else ${rateLimitTable.count} + 1 end`,
        resetAt: sql`case when ${ended} then ${nextReset} else ${rateLimitTable.resetAt} end`,
      },
    })
    .returning({
      count: rateLimitTable.count,
      resetAt: rateLimitTable.resetAt,
    });
  return window && window.count > max ? { max, ...window } : undefined;
}
