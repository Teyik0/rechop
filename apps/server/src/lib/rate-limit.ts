import { db } from "@rechop/server/lib/db";
import { and, eq, gt, lte, sql } from "drizzle-orm";

import { rateLimitTable } from "../../drizzle/schema";
import { PLANS } from "../modules/subscriptions/constants";

export const LIMITS = {
  "discount:user": { max: 10, period: "1 minute" },
  "discount:ip": { max: 30, period: "1 minute" },
  "return:session": { max: 10, period: "1 minute" },
  "address:user": { max: 200, period: "1 hour" },
  "address:platform": { max: 5000, period: "24 hours" },
  "chat:organization": { max: PLANS.FREE.messages, period: "24 hours" },
  "chat:platform": { max: 1000, period: "24 hours" },
  "withdrawal:ip": { max: 10, period: "1 hour" },
  "image-url:organization": { max: 1000, period: "1 hour" },
} as const;

export async function overLimit(
  limit: keyof typeof LIMITS,
  id = "",
  uses = 1,
  max: number = LIMITS[limit].max,
) {
  const { period } = LIMITS[limit];
  await db
    .delete(rateLimitTable)
    .where(lte(rateLimitTable.resetAt, sql`now()`));
  const ended = sql`${rateLimitTable.resetAt} <= now()`;
  const nextReset = sql`now() + ${period}::interval`;
  const [window] = await db
    .insert(rateLimitTable)
    .values({ key: `${limit}:${id}`, count: uses, resetAt: nextReset })
    .onConflictDoUpdate({
      target: rateLimitTable.key,
      set: {
        count: sql`case when ${ended} then ${uses}::int else greatest(${rateLimitTable.count}, least(${rateLimitTable.count}, ${max}::int) + ${uses}::int) end`,
        resetAt: sql`case when ${ended} then ${nextReset} else ${rateLimitTable.resetAt} end`,
      },
    })
    .returning({
      count: rateLimitTable.count,
      resetAt: rateLimitTable.resetAt,
    });
  return window && window.count > max ? { max, ...window } : undefined;
}

export async function usedOf(
  limit: keyof typeof LIMITS,
  id = "",
  max: number = LIMITS[limit].max,
) {
  const [window] = await db
    .select({ count: rateLimitTable.count })
    .from(rateLimitTable)
    .where(
      and(
        eq(rateLimitTable.key, `${limit}:${id}`),
        gt(rateLimitTable.resetAt, sql`now()`),
      ),
    );
  return { used: Math.min(window?.count ?? 0, max), max };
}
